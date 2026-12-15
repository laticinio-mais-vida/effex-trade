"""Sincroniza os clientes do ERP com o EFFEX Trade, com as vendas dos últimos 2 meses de cada um e os vendedores.

Lê a tabela CLIENTES, os vendedores (VENDEDORES) e as vendas (VENDAS e LISTAVENDA) da cópia do banco do ERP (Firebird
2.1, só leitura) e manda tudo para o servidor num pacote só, compactado e assinado com HMAC-SHA256 da hora do envio e do hash do conteúdo (o
mesmo esquema do BI Mais Vida). A chave fica no config.ini e na SYNC_KEY do servidor e nunca trafega.

O servidor cadastra os clientes novos, atualiza os que mudaram e inativa os que saíram do ERP. A localização
(latitude e longitude) também vem do ERP, até alguém editá-la no painel ou pela planilha: a editada não muda mais.
As vendas são as notas de venda a cliente não canceladas de MESES_VENDAS meses até o último dia com venda na cópia do
banco, com os produtos de cada uma; a cada envio o servidor troca o período inteiro. Com elas o servidor monta o
catálogo de produtos (código e nome do ERP) e o mix de cada cliente: os produtos que ele comprou no período, que o
promotor procura nas fotos de depois para apontar a ruptura. Se a leitura das vendas falhar, os clientes vão assim
mesmo e o servidor fica com as vendas, o catálogo e o mix do envio anterior.
Cada cliente vai com o vendedor dele no ERP (CLIENTES.ID_VENDEDOR): é a carteira que diz quais fotos cada vendedor avalia
no app. A lista de vendedores vai junto para o painel escolher qual vendedor do ERP é cada usuário; se a leitura dela
falhar, o servidor fica com a lista do envio anterior.

Uso: dois cliques em sincronizar-clientes.bat, ou: python sincronizar.py [--forcar]
"""
from __future__ import annotations

import argparse
import calendar
import configparser
import datetime as dt
import gzip
import hashlib
import hmac
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

PASTA = Path(__file__).resolve().parent
ROTA = "/sync/clientes"
# LATITUDADE (assim mesmo, no ERP) e LONGITUDE são a localização do cliente; a de entrega só entra quando ela falta
CONSULTA = ("SELECT ID_CLIENTE, NOME, RAZAOSOCIAL, CIDADE, ESTADO, INATIVO, LATITUDADE, LONGITUDE, "
            "LATITUDEENTREGA, LONGITUDEENTREGA{extras} FROM CLIENTES")
# Vendedor do cliente (a carteira de cada vendedor). Se a coluna sumir do ERP, os clientes vão sem ele e o servidor
# mantém o que já tinha
COLUNA_VENDEDOR = "ID_VENDEDOR"
CONSULTA_VENDEDORES = "SELECT ID_VENDEDOR, NOME, NOMECOMPLETO, INATIVO FROM VENDEDORES"
# O CPF/CNPJ é a chave do cliente no relatório de tempos. O nome da coluna em CLIENTES é descoberto no próprio banco (a
# primeira que combina, nesta ordem); sem nenhuma, os clientes vão sem o documento e o envio segue com um aviso
COLUNAS_DOCUMENTO = ("CNPJ", "CPFCNPJ", "CNPJCPF", "CNPJ_CPF", "CPF_CNPJ", "CGC", "CPF")
# Vendas: as notas de venda não canceladas a cliente (a venda a funcionário, fornecedor ou produtor tem outro
# TIPOCLIENTE e usa o código do cadastro deles, não o de CLIENTES), com o total de cada produto na nota. O valor é o
# VALORTOTALITEM, o mesmo do faturamento no BI Mais Vida, sem descontar devoluções. Nome, unidade e código (CODIGO, o
# que aparece no ERP, como A51000; o ID_PRODUTO é o código interno) vêm de PRODUTOS
MESES_VENDAS = 2
# O período termina no último dia com venda na cópia, e não na data do arquivo: a cópia nova é gravada por cima da
# anterior e o Windows mantém a data de criação dela
CONSULTA_ULTIMA_VENDA = ("SELECT MAX(v.DATA) FROM VENDAS v "
                         "WHERE v.DATA < ? AND v.DATACANCELAMENTO IS NULL AND v.TIPOCLIENTE = 'CLIENTE'")
CONSULTA_VENDAS = ("SELECT v.ID_VENDA, CAST(v.DATA AS DATE), v.ID_CLIENTE, v.NOTAFISCAL, l.ID_ITEM, p.NOME, p.UNIDADE, "
                   "p.CODIGO, SUM(l.QUANTIDADE), SUM(l.VALORTOTALITEM) "
                   "FROM VENDAS v JOIN LISTAVENDA l ON l.ID_VENDA = v.ID_VENDA "
                   "LEFT JOIN PRODUTOS p ON p.ID_PRODUTO = l.ID_ITEM "
                   "WHERE v.DATA >= ? AND v.DATA < ? AND v.DATACANCELAMENTO IS NULL AND v.TIPOCLIENTE = 'CLIENTE' "
                   "AND l.ID_ITEM IS NOT NULL "
                   "GROUP BY 1, 2, 3, 4, 5, 6, 7, 8")
# Cópia do banco mais velha que isso ganha um aviso (a sincronização segue)
DIAS_COPIA_VELHA = 2


class Problema(Exception):
    """Erro com uma mensagem para quem rodou a sincronização."""

    def __init__(self, mensagem: str, codigo: str | None = None):
        super().__init__(mensagem)
        self.codigo = codigo


def registrar(texto: str) -> None:
    """Uma linha por execução em sincronizar.log, para conferir depois."""
    try:
        with open(PASTA / "sincronizar.log", "a", encoding="utf-8") as f:
            f.write(f"{dt.datetime.now():%Y-%m-%d %H:%M:%S}  {texto}\n")
    except OSError:
        pass


def ler_config() -> configparser.ConfigParser:
    arquivo = PASTA / "config.ini"
    if not arquivo.exists():
        raise Problema(f"falta o arquivo {arquivo}: copie o config.exemplo.ini para config.ini e preencha")
    ini = configparser.ConfigParser(interpolation=None)
    ini.read(arquivo, encoding="utf-8")
    return ini


def conferir_destino(destino: str, chave: str) -> None:
    if not chave:
        raise Problema("falta a chave em [envio] no config.ini (é a SYNC_KEY do servidor)")
    u = urlparse(destino)
    if u.scheme != "https" and not (u.scheme == "http" and u.hostname in ("127.0.0.1", "localhost")):
        raise Problema(f"o destino em [envio] precisa começar com https:// ({destino or 'vazio'})")


def ativo(inativo) -> bool:
    """INATIVO do ERP: 0 ou vazio = ativo."""
    if inativo is None:
        return True
    if isinstance(inativo, str):
        return inativo.strip().upper() not in ("1", "S", "T", "Y")
    return int(inativo) == 0


def texto(valor, limite: int) -> str | None:
    return ("" if valor is None else str(valor)).strip()[:limite] or None


def meses_antes(dia: dt.date, meses: int) -> dt.date:
    """O mesmo dia `meses` meses antes; num mês mais curto, o último dia dele (31/12 -> 31/10, 30/04 -> 28/02)."""
    ano, mes = divmod(dia.year * 12 + dia.month - 1 - meses, 12)
    return dt.date(ano, mes + 1, min(dia.day, calendar.monthrange(ano, mes + 1)[1]))


def data_br(iso: str) -> str:
    return f"{dt.date.fromisoformat(iso):%d/%m/%Y}"


def reais(valor: float) -> str:
    return "R$ " + f"{valor:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


def ponto(lat, lng) -> tuple[float, float] | None:
    """Coordenada preenchida (0 nas duas conta como vazia). A conferência dos limites fica no servidor."""
    if lat is None or lng is None:
        return None
    lat, lng = float(lat), float(lng)
    return None if lat == 0 and lng == 0 else (lat, lng)


def dia(valor) -> dt.date | None:
    return valor.date() if isinstance(valor, dt.datetime) else valor


def ler_vendas(bd, hoje: dt.date) -> dict:
    """As vendas de MESES_VENDAS meses até o último dia com venda na cópia: uma por nota, com os produtos dela.
    Data digitada errada no futuro (depois de hoje) fica de fora."""
    amanha = dt.datetime.combine(hoje + dt.timedelta(days=1), dt.time())
    fim = dia(bd.consulta(CONSULTA_ULTIMA_VENDA, (amanha,))[0][0]) or hoje
    inicio = meses_antes(fim, MESES_VENDAS)
    de = dt.datetime.combine(inicio, dt.time())
    ate = dt.datetime.combine(fim + dt.timedelta(days=1), dt.time())
    vendas: dict[int, dict] = {}
    produtos: dict[int, dict] = {}
    for id_venda, data, id_cliente, nota, id_produto, nome, unidade, codigo, quantidade, valor in bd.consulta(CONSULTA_VENDAS, (de, ate)):
        if id_cliente is None or int(id_cliente) <= 0:
            continue
        venda = vendas.get(id_venda)
        if venda is None:
            venda = vendas[id_venda] = {"erpId": int(id_venda), "clientErpId": int(id_cliente),
                                        "date": dia(data).isoformat(), "invoice": texto(nota, 40), "items": []}
        venda["items"].append({"product": int(id_produto), "quantity": round(float(quantidade or 0), 3),
                               "value": round(float(valor or 0), 2)})
        produtos.setdefault(int(id_produto), {"erpId": int(id_produto), "code": texto(codigo, 40), "name": texto(nome, 200),
                                              "unit": texto(unidade, 20)})
    return {"from": inicio.isoformat(), "to": fim.isoformat(), "products": list(produtos.values()),
            "list": list(vendas.values())}


def colunas_clientes(bd) -> list[str]:
    return [str(n).strip().upper() for (n,) in bd.consulta(
        "SELECT RDB$FIELD_NAME FROM RDB$RELATION_FIELDS WHERE RDB$RELATION_NAME = 'CLIENTES'")]


def ler_vendedores(bd) -> list[dict]:
    """Os vendedores do ERP (ativos e inativos): o painel escolhe deles qual vendedor do ERP é cada usuário."""
    vendedores = []
    for id_vendedor, nome, nome_completo, inativo in bd.consulta(CONSULTA_VENDEDORES):
        if id_vendedor is None or int(id_vendedor) <= 0:
            continue
        vendedores.append({"erpId": int(id_vendedor), "name": texto(nome, 120), "fullName": texto(nome_completo, 200),
                           "active": ativo(inativo)})
    return vendedores


def achar_coluna_documento(nomes: list[str]) -> str | None:
    """Coluna de CPF/CNPJ da tabela CLIENTES: uma das conhecidas ou, na falta, a primeira com CNPJ no nome."""
    for candidata in COLUNAS_DOCUMENTO:
        if candidata in nomes:
            return candidata
    return next((n for n in nomes if "CNPJ" in n), None)


def ler_banco(ini: configparser.ConfigParser) -> tuple[list[dict], dict | None, str | None, list[dict] | None, str | None, dt.datetime]:
    """Clientes, vendas e vendedores da cópia do banco, na mesma transação. Sem as vendas ou sem os vendedores (None),
    vem o erro da leitura deles."""
    from fb import BancoSomenteLeitura  # só aqui: o fdb e o Firebird só são necessários para ler o banco

    b = ini["banco"]
    arquivo = Path(b.get("arquivo", "").strip())
    if not arquivo.is_file():
        raise Problema(f"a cópia do banco não está em {arquivo} (confira [banco] arquivo no config.ini)")
    senha = b.get("senha", "").strip()
    if not senha or senha == "COLOQUE_A_SENHA_AQUI":
        raise Problema("falta a senha do banco em [banco] no config.ini")
    # Data da cópia: a criação do arquivo. A de modificação não serve, porque o Firebird regrava o cabeçalho do .GDB
    # a cada conexão (inclusive as do BI); no Windows, st_ctime é a criação
    st = arquivo.stat()
    copia = dt.datetime.fromtimestamp(getattr(st, "st_birthtime", st.st_ctime)).astimezone()
    vendas, erro_vendas = None, None
    vendedores, erro_vendedores = None, None
    try:
        with BancoSomenteLeitura(str(arquivo), b.get("usuario", "SYSDBA"), senha, host=b.get("host", "localhost"),
                                 fbclient=b.get("fbclient") or None, codificacao=b.get("codificacao", "cp1252")) as bd:
            nomes = colunas_clientes(bd)
            coluna_documento = achar_coluna_documento(nomes)
            if coluna_documento:
                print(f"CPF/CNPJ dos clientes lido de CLIENTES.{coluna_documento}")
            else:
                print("AVISO: não achei a coluna de CPF/CNPJ em CLIENTES: os clientes vão sem o documento.")
            com_vendedor = COLUNA_VENDEDOR in nomes
            if not com_vendedor:
                print(f"AVISO: não achei CLIENTES.{COLUNA_VENDEDOR}: os clientes vão sem o vendedor (o site mantém o que já tinha).")
            extras = [c for c in (coluna_documento, COLUNA_VENDEDOR if com_vendedor else None) if c]
            linhas = bd.consulta(CONSULTA.format(extras="".join(f", {c}" for c in extras)))
            # À parte: se a leitura das vendas ou dos vendedores falhar (ex.: uma tabela mudou no ERP), os clientes vão
            # assim mesmo
            try:
                vendas = ler_vendas(bd, dt.date.today())
            except Exception as e:
                erro_vendas = " ".join(str(e).split()) or type(e).__name__
            try:
                vendedores = ler_vendedores(bd)
            except Exception as e:
                erro_vendedores = " ".join(str(e).split()) or type(e).__name__
    except Exception as e:
        raise Problema(f"falha ao ler o banco: {e}\n  Confira se o serviço 'Firebird Server - DefaultInstance' está rodando "
                       "e se a cópia do banco terminou de ser gravada.") from None
    clientes = []
    for linha in linhas:
        id_cliente, nome, razao, cidade, uf, inativo, lat, lng, lat_entrega, lng_entrega = linha[:10]
        extra = dict(zip(extras, linha[10:]))
        if id_cliente is None or int(id_cliente) <= 0:
            continue
        p = ponto(lat, lng) or ponto(lat_entrega, lng_entrega)
        cliente = {"erpId": int(id_cliente), "name": texto(nome, 200), "legalName": texto(razao, 200),
                   "city": texto(cidade, 120), "state": texto(uf, 20), "active": ativo(inativo),
                   "document": texto(extra.get(coluna_documento), 30) if coluna_documento else None,
                   "latitude": p[0] if p else None, "longitude": p[1] if p else None}
        if com_vendedor:
            # Sem vendedor (vazio ou 0) vai como null: o cliente fica fora da carteira de todos
            vendedor = extra[COLUNA_VENDEDOR]
            cliente["sellerErpId"] = int(vendedor) if vendedor is not None and int(vendedor) > 0 else None
        clientes.append(cliente)
    if not clientes:
        raise Problema("a tabela CLIENTES veio vazia: a cópia do banco está completa?")
    return clientes, vendas, erro_vendas, vendedores, erro_vendedores, copia


def enviar(destino: str, chave: str, corpo: bytes) -> dict:
    data = str(int(time.time()))
    assinatura = hmac.new(chave.encode(), f"{data}\n{hashlib.sha256(corpo).hexdigest()}".encode(), hashlib.sha256).hexdigest()
    req = urllib.request.Request(destino + ROTA, data=corpo, method="POST", headers={
        "Content-Type": "application/gzip",
        "User-Agent": "EffexTrade-sincronizacao/1.0",
        "X-Effex-Data": data,
        "X-Effex-Assinatura": assinatura,
    })
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            erro = json.loads(e.read())
        except Exception:
            erro = {}
        raise Problema(f"o servidor recusou o envio ({e.code}): {erro.get('error') or e.reason}", erro.get("code")) from None
    except urllib.error.URLError as e:
        raise Problema(f"sem conexão com {destino}: {e.reason}") from None


def main() -> int:
    parser = argparse.ArgumentParser(description="Sincroniza os clientes do ERP com o EFFEX Trade, com as vendas dos "
                                                 f"últimos {MESES_VENDAS} meses.")
    parser.add_argument("--forcar", action="store_true",
                        help="confirma quando muitos clientes ficariam inativos de uma vez (o servidor pede confirmação)")
    args = parser.parse_args()

    print("EFFEX Trade - sincronização dos clientes com o ERP\n")
    try:
        ini = ler_config()
        destino = ini.get("envio", "destino", fallback="").strip().rstrip("/")
        chave = ini.get("envio", "chave", fallback="").strip()
        conferir_destino(destino, chave)

        print("Lendo os clientes, as vendas e os vendedores da cópia do banco...")
        clientes, vendas, erro_vendas, vendedores, erro_vendedores, copia = ler_banco(ini)
        ativos = sum(c["active"] for c in clientes)
        com_ponto = sum(1 for c in clientes if c["active"] and c["latitude"] is not None)
        print(f"  {len(clientes)} clientes no ERP ({ativos} ativos, {com_ponto} deles com localização). "
              f"Cópia do banco de {copia:%d/%m/%Y às %H:%M}.")
        if dt.datetime.now().astimezone() - copia > dt.timedelta(days=DIAS_COPIA_VELHA):
            print(f"  Atenção: a cópia do banco tem mais de {DIAS_COPIA_VELHA} dias.")
        if vendas is not None:
            notas = vendas["list"]
            print(f"  {len(notas)} vendas de {data_br(vendas['from'])} a {data_br(vendas['to'])}: "
                  f"{len({v['clientErpId'] for v in notas})} clientes, {sum(len(v['items']) for v in notas)} itens, "
                  f"{reais(sum(i['value'] for v in notas for i in v['items']))}.")
        else:
            print(f"  Atenção: as vendas não foram lidas ({erro_vendas}).\n"
                  "  Os clientes vão assim mesmo, e o site continua com as vendas do último envio.")
        if vendedores is not None:
            com_vendedor = sum(1 for c in clientes if c["active"] and c.get("sellerErpId"))
            print(f"  {len(vendedores)} vendedores no ERP ({sum(v['active'] for v in vendedores)} ativos); "
                  f"{com_vendedor} clientes ativos com vendedor.")
        else:
            print(f"  Atenção: os vendedores não foram lidos ({erro_vendedores}).\n"
                  "  Os clientes vão assim mesmo, e o site continua com a lista de vendedores do último envio.")

        pacote = {"sourceModifiedAt": copia.isoformat(timespec="seconds"), "clients": clientes}
        if vendas is not None:
            pacote["sales"] = vendas
        if vendedores is not None:
            pacote["sellers"] = vendedores
        if args.forcar:
            pacote["force"] = True
        corpo = gzip.compress(json.dumps(pacote, ensure_ascii=False).encode("utf-8"))
        print(f"Enviando para {destino} ({len(corpo) / 1024:.0f} KB)...")
        r = enviar(destino, chave, corpo)
    except Problema as e:
        print(f"\nNÃO SINCRONIZOU: {e}")
        if e.codigo == "MUITOS_INATIVADOS":
            print("\nSe estiver certo (os clientes saíram mesmo do ERP), rode de novo confirmando:\n"
                  "  sincronizar-clientes.bat --forcar")
        registrar(f"ERRO  {e}")
        return 1

    print("\nSincronização concluída:")
    print(f"  {r['created']} novos, {r['updated']} alterados, {r['inactivated']} inativados, {r['reactivated']} reativados")
    if r.get("linked"):
        print(f"  {r['linked']} ligados a clientes que já estavam cadastrados no EFFEX")
    if r.get("located"):
        print(f"  {r['located']} localizações vindas do ERP (novas ou atualizadas)")
    if r.get("keptManual"):
        print(f"  {r['keptManual']} localizações editadas no painel mantidas (o ERP tem outra)")
    print(f"  {r['unchanged']} sem alteração")
    if r.get("unlocated"):
        print(f"  {r['unlocated']} clientes ativos ainda sem localização: preencha no painel, em Clientes")
    s = r.get("sales")
    m = r.get("mix")
    if s:
        print(f"  Vendas de {data_br(s['from'])} a {data_br(s['to'])} guardadas: {s['total']} vendas de {s['clients']} clientes")
        resumo_vendas = f"{s['total']} vendas de {data_br(s['from'])} a {data_br(s['to'])}"
        if m:
            p = m["products"]
            ligados = f", {p['linked']} ligados aos já cadastrados" if p["linked"] else ""
            print(f"  Produtos das vendas no catálogo: {p['total']} ({p['created']} novos, {p['updated']} alterados{ligados})")
            print(f"  Mix (o que cada cliente comprou no período): {m['clients']} clientes, {m['rows']} produtos no total, "
                  f"{m['added']} entraram e {m['removed']} saíram")
            resumo_vendas += f"; mix de {m['clients']} clientes ({m['rows']} produtos)"
        else:
            # Servidor que guarda as vendas mas ainda não monta o mix
            print("  Aviso: o servidor não montou o mix dos clientes. Ele ainda está na versão anterior: publique a versão nova da API.")
            resumo_vendas += "; mix não montado pelo servidor"
    elif vendas is not None:
        # Servidor ainda na versão anterior: ele aceita o pacote e ignora as vendas
        print("  Aviso: o servidor não guardou as vendas. Ele ainda está na versão anterior: publique a versão nova da API.")
        resumo_vendas = "vendas não guardadas pelo servidor"
    else:
        resumo_vendas = f"vendas não lidas: {erro_vendas}"
    v = r.get("sellers")
    if v:
        print(f"  Vendedores do ERP guardados: {v['total']} ({v['active']} ativos); {v['clients']} clientes ativos com vendedor")
        resumo_vendas += f"; {v['total']} vendedores, {v['clients']} clientes com vendedor"
    elif vendedores is not None:
        # Servidor ainda na versão anterior: ele aceita o pacote e ignora os vendedores
        print("  Aviso: o servidor não guardou os vendedores. Ele ainda está na versão anterior: publique a versão nova da API.")
        resumo_vendas += "; vendedores não guardados pelo servidor"
    else:
        resumo_vendas += f"; vendedores não lidos: {erro_vendedores}"
    for aviso in r.get("warnings", []):
        print(f"  Aviso: {aviso}")
    registrar(f"OK    {r['total']} clientes: {r['created']} novos, {r['updated']} alterados, {r['inactivated']} inativados, "
              f"{r['reactivated']} reativados, {r.get('linked', 0)} ligados, {r.get('located', 0)} localizações do ERP, "
              f"{r.get('keptManual', 0)} do painel mantidas; {resumo_vendas} ({destino})")
    return 0


if __name__ == "__main__":
    sys.exit(main())

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";
import { StyleSheet, Text, View } from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import {
  CabecalhoSecao,
  Carregando,
  CartaoItem,
  EmptyState,
  ErroCarregar,
  ProgressBar,
  Screen,
  TopoMarca,
} from "@/components/ui";
import { useMinuteTick } from "@/features/supervisor/alerts";
import { api } from "@/lib/api";
import { formatTime, isSignalStale, sinceLabel } from "@/lib/format";
import { useCascataLista } from "@/lib/motion";
import { space, tabular, type, type TomStatus } from "@/lib/theme";
import type { SupervisorAlert, Team } from "@/lib/types";
import { useQuery } from "@/lib/useQuery";

type TeamPromotor = Team["promotores"][number];

/** Onde o promotor está agora, numa linha. */
function whereNow(p: TeamPromotor) {
  if (p.lunch && !p.lunch.end)
    return `Em almoço desde ${formatTime(p.lunch.start)}`;
  if (p.currentVisit)
    return `Em ${p.currentVisit.clientName}${p.currentVisit.since ? ` desde ${formatTime(p.currentVisit.since)}` : ""}`;
  if (p.dayClosed) return "Roteiro encerrado";
  if (!p.workStart) return "Ainda não abriu o primeiro atendimento";
  return "Em deslocamento";
}

/**
 * Equipe do supervisor (desenho do Codex: topo marinho com a marca). Exceções primeiro (sem sinal, almoço acima do
 * limite). Cada promotor num card: o último sinal em cima, o nome com o andamento à direita ("2 de 6"), onde está, a
 * barra do dia com a legenda em texto e, no rodapé, a exceção em vermelho. Tocar abre o dia do promotor. Na primeira
 * abertura da sessão, os cards sobem um a um.
 */
export default function Equipe() {
  const router = useRouter();
  const query = useQuery(async () => {
    const [team, alerts] = await Promise.all([
      api<Team>("/supervisor/team"),
      api<SupervisorAlert[]>("/supervisor/alerts?state=todos").catch(
        () => [] as SupervisorAlert[],
      ),
    ]);
    return { team, alerts };
  });
  const reload = query.reload;
  const entrada = useCascataLista("supervisor-equipe", !!query.data);
  useMinuteTick();
  useFocusEffect(
    useCallback(() => {
      void reload();
      const timer = setInterval(() => void reload(), 60_000);
      return () => clearInterval(timer);
    }, [reload]),
  );

  const topo = (
    <TopoMarca titulo="Equipe" subtitulo="Acompanhamento dos roteiros" />
  );
  if (query.loading && !query.data) {
    return (
      <Screen padded={false}>
        {topo}
        <View style={estilos.corpo}>
          <Carregando texto="Buscando a equipe…" linhas={4} />
        </View>
      </Screen>
    );
  }
  if (query.error && !query.data) {
    return (
      <Screen
        padded={false}
        refreshing={query.refreshing}
        onRefresh={query.refresh}
      >
        {topo}
        <View style={estilos.corpo}>
          <ErroCarregar
            title="Não foi possível carregar a equipe"
            text="Confira sua conexão e tente de novo."
            onRetry={query.refresh}
          />
        </View>
      </Screen>
    );
  }
  const { team, alerts } = query.data!;
  // Promotor com alerta ainda sem "ciente" ou ainda em almoço acima do limite
  const alerted = new Set(
    alerts
      .filter((a) => !a.acknowledgedAt || !a.resolvedAt)
      .map((a) => a.promotor.id),
  );
  const noSignal = (p: TeamPromotor) =>
    !p.dayClosed && isSignalStale(p.lastPingAt);
  const lunchOver = (p: TeamPromotor) =>
    alerted.has(p.id) || (!!p.lunch && !p.lunch.end && p.lunch.overdue);
  const exception = (p: TeamPromotor) => noSignal(p) || lunchOver(p);
  const promotores = [...team.promotores].sort(
    (a, b) => Number(exception(b)) - Number(exception(a)),
  );

  return (
    <Screen
      padded={false}
      refreshing={query.refreshing}
      onRefresh={query.refresh}
    >
      {topo}
      <View style={estilos.corpo}>
        <CabecalhoSecao
          semLinha
          titulo="Promotores hoje"
          total={promotores.length > 0 ? promotores.length : null}
        />
        {promotores.length === 0 ? (
          <EmptyState
            icone="people-outline"
            title="Nenhum promotor na sua equipe"
            text="Os promotores ligados a você aparecem aqui com o andamento do dia."
          />
        ) : null}
        {promotores.map((p, i) => {
          const t = p.today;
          const finished = t.done + t.justified;
          const stale = noSignal(p);
          const late = lunchOver(p);
          const onde = whereNow(p);
          // Só a exceção vai para o rodapé (texto estável: o "há X min" fica na linha de cima, que não anima)
          const status: { texto: string; tom: TomStatus } | null =
            late && stale
              ? { texto: "Almoço acima do limite · sem sinal", tom: "naoFeito" }
              : late
                ? { texto: "Almoço acima do limite", tom: "naoFeito" }
                : stale
                  ? { texto: "Sem sinal", tom: "naoFeito" }
                  : null;
          return (
            <CartaoItem
              key={p.id}
              entrada={entrada(i)}
              onPress={() =>
                router.push(
                  `/supervisor/promotor/${p.id}?nome=${encodeURIComponent(p.name)}`,
                )
              }
              rotulo={[p.name, onde, `${finished} de ${t.total}`, status?.texto]
                .filter(Boolean)
                .join(", ")}
              icone="person-outline"
              tomIcone="azul"
              sobre={
                p.lastPingAt
                  ? `Último sinal ${sinceLabel(p.lastPingAt)}`
                  : "Sem sinal hoje"
              }
              titulo={p.name}
              valor={`${finished} de ${t.total}`}
              descricao={onde}
              status={status}
            >
              <ProgressBar
                done={t.done}
                justified={t.justified}
                inProgress={t.inProgress}
                total={t.total}
              />
              <Text style={[type.secundario, tabular]}>
                {[
                  `${t.done} ${t.done === 1 ? "feito" : "feitos"}`,
                  t.justified > 0
                    ? `${t.justified} ${t.justified === 1 ? "justificado" : "justificados"}`
                    : null,
                  t.inProgress > 0 ? `${t.inProgress} em atendimento` : null,
                  p.dayClosed
                    ? `${t.pending} ${t.pending === 1 ? "não feito" : "não feitos"}`
                    : `${t.pending} a fazer`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </CartaoItem>
          );
        })}

        {team.vendedores.length > 0 ? (
          <LayoutAnimationConfig skipExiting>
            <CabecalhoSecao
              titulo="Vendedores"
              total={team.vendedores.length}
            />
          </LayoutAnimationConfig>
        ) : null}
        {team.vendedores.map((v, i) => (
          <CartaoItem
            key={v.id}
            entrada={entrada(promotores.length + i)}
            onPress={() => router.push("/supervisor/fotos?secao=vendedores")}
            rotulo={`${v.name}, ${v.pendingReviews > 0 ? `${v.pendingReviews} a conferir` : "tudo conferido"}`}
            icone="person-outline"
            tomIcone="azul"
            titulo={v.name}
            status={
              v.pendingReviews > 0
                ? { texto: `${v.pendingReviews} a conferir`, tom: "pendente" }
                : { texto: "Tudo conferido", tom: "feito" }
            }
          />
        ))}
      </View>
    </Screen>
  );
}

const estilos = StyleSheet.create({
  corpo: { padding: space.lg, gap: space.sm },
});

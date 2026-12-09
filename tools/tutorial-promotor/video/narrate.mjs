/**
 * Gera a narração do tutorial com voz sintética (ElevenLabs), uma fala por arquivo, com o tempo de cada letra — é por
 * esse tempo que o vídeo sincroniza legendas e destaques com a fala.
 *
 * Só refaz as falas cujo texto mudou (ou as vizinhas, porque a entonação leva em conta a fala anterior e a seguinte).
 * Uso: ELEVENLABS_API_KEY=... node video/narrate.mjs          (ELEVENLABS_VOICE troca a voz)
 * Saída: out/narration/<capitulo>.<fala>.mp3 e .json
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { lines } from './narration.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'out', 'narration')
const VOICE = process.env.ELEVENLABS_VOICE ?? '8EY2gK6oUxZCDZAlvUpZ'
const MODEL = 'eleven_multilingual_v2'
const SETTINGS = { stability: 0.55, similarity_boost: 0.75, style: 0, use_speaker_boost: true }
const KEY = process.env.ELEVENLABS_API_KEY
if (!KEY) throw new Error('Defina ELEVENLABS_API_KEY para gerar a narração.')

fs.mkdirSync(OUT, { recursive: true })

function speak(body) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'narracao-'))
  try {
    const bodyFile = path.join(tmp, 'body.json')
    const outFile = path.join(tmp, 'out.json')
    fs.writeFileSync(bodyFile, JSON.stringify(body))
    // curl (e não fetch) para respeitar o proxy e os certificados configurados na máquina
    const status = execFileSync(
      'curl',
      ['-sS', '--max-time', '120', '-X', 'POST', `https://api.elevenlabs.io/v1/text-to-speech/${VOICE}/with-timestamps?output_format=mp3_44100_128`,
        '-H', `xi-api-key: ${KEY}`, '-H', 'Content-Type: application/json', '--data-binary', `@${bodyFile}`, '-o', outFile, '-w', '%{http_code}'],
      { encoding: 'utf8' },
    )
    const text = fs.readFileSync(outFile, 'utf8')
    if (status.trim() !== '200') throw new Error(`Voz sintética respondeu ${status}: ${text.slice(0, 300)}`)
    return JSON.parse(text)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

let made = 0
for (const [i, line] of lines.entries()) {
  const previous = lines[i - 1]?.text
  const next = lines[i + 1]?.text
  const body = { text: line.text, model_id: MODEL, voice_settings: SETTINGS, previous_text: previous, next_text: next, seed: 20261209 }
  const hash = createHash('sha1').update(JSON.stringify([VOICE, body])).digest('hex')
  const metaFile = path.join(OUT, `${line.id}.json`)
  const audioFile = path.join(OUT, `${line.id}.mp3`)
  if (fs.existsSync(metaFile) && fs.existsSync(audioFile) && JSON.parse(fs.readFileSync(metaFile, 'utf8')).hash === hash) continue

  const result = speak(body)
  const alignment = result.alignment
  fs.writeFileSync(audioFile, Buffer.from(result.audio_base64, 'base64'))
  const duration = Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audioFile], { encoding: 'utf8' }).trim(),
  )
  fs.writeFileSync(
    metaFile,
    JSON.stringify({
      hash,
      text: line.text,
      duration,
      chars: alignment.characters,
      starts: alignment.character_start_times_seconds.map((t) => Math.round(t * 1000) / 1000),
      ends: alignment.character_end_times_seconds.map((t) => Math.round(t * 1000) / 1000),
    }),
  )
  made++
  console.log(`${line.id}: ${duration.toFixed(2)} s`)
}

const total = lines.reduce((sum, line) => sum + JSON.parse(fs.readFileSync(path.join(OUT, `${line.id}.json`), 'utf8')).duration, 0)
console.log(`${made} fala(s) gerada(s); narração inteira: ${Math.floor(total / 60)} min ${Math.round(total % 60)} s em ${OUT}`)

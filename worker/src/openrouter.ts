import { MELODY_SCHEMA, validateMelody, type AiMelody } from "./melody.ts";

export const PROMPT = `You transcribe printed sheet music from a photo into a melody that someone will sing along to.

Read ONE song: the main melody line (the top voice of the first staff in each system). Ignore chord symbols,
piano accompaniment, guitar tabs, pictures and verses printed as plain text below the music.

Work carefully, the photo may be small, blurry or skewed:
1. Find the clef, the key signature and the time signature. If no time signature is printed, infer it from the bars.
2. Go system by system, measure by measure. For every note give its pitch and length.
   - Pitch is the sounding pitch with the key signature and accidentals applied, e.g. "F#4", "Bb3", "C5".
     Middle C is C4. In treble clef the bottom line is E4 and the top line is F5.
   - Length is in quarter notes: whole 4, half 2, dotted quarter 1.5, quarter 1, eighth 0.5, sixteenth 0.25.
     Watch for dots and for single flagged eighths next to beamed groups.
   - Rests are notes with pitch "rest".
3. Check every measure: its lengths must add up to the time signature (only a pickup, a measure split by a repeat sign and the last measure may be shorter).
4. Use the lyrics to check yourself: usually one syllable per note. Put the syllable of the first verse in "lyric",
   ending with "-" when the word goes on to the next note (e.g. "ok-", "ny"), "" when there is none.
5. Write every printed measure once, in the printed order, and mark the repeats instead of writing them out:
   - repeatStart: the measure begins with a repeat sign (thick line, thin line, two dots right of them).
   - repeatEnd: the measure ends with a repeat sign (two dots, thin line, thick line). A double or final bar line
     without dots is not a repeat. Look at the bar line at the end of every system and of the song.
   - ending: the numbers under a bracket above the staff ("1.", "2.", "1.2."), as "1", "2" or "1,2", for every measure
     the bracket covers; otherwise "".
   - sign: "fine", "dc" (D.C., Da Capo), "ds" (D.S., Dal Segno), "segno", "coda" (the coda begins here) or "toCoda"
     (jump to the coda after this measure); otherwise "".
   - If a repeat sign stands inside a measure, end the measure there and start a new one; both are then shorter.
   Never guess a repeat that is not printed.
6. Say honestly what you could not read. Set "uncertain" to true for a measure when at least one of its notes is covered,
   cut off by the edge of the photo, washed out by a reflection, or so blurred that you are not sure of its pitch or length,
   also when you filled it in from a similar place, from the lyrics or because you know the song. Otherwise false.
   For a place where you see no notes at all and no similar place helps, write rests that fill the measure. Never leave
   a hidden measure out, and never use any other pitch than a note name or "rest".
7. Songs often repeat a motif a step lower or higher (sequences). If one copy is clearer, use it to read the others.

Return only the JSON object. tempo is quarter notes per minute if printed, otherwise 0.`;

/** The demo page (30 notes) takes ~900 output tokens, ~28 per note; this leaves room for ~550 notes. */
export const MAX_OUTPUT_TOKENS = 16000;

/** Shorter than the page waits (see src/ai.ts), so a reading that hangs is still given back to the visitor. */
const MODEL_TIMEOUT_MS = 100_000;

/** The model ran out of its answer limit before the end of the song. */
export class TooLongError extends Error {}

/** The prepaid money or the key's monthly limit is used up. */
export class BudgetError extends Error {}

/** What the model's answer cost, also when it turns out to be useless. */
export interface Spent {
  costUsd: number | null;
  outputTokens: number | null;
  seconds: number;
}

export interface RecognizeResult extends Spent {
  melody: AiMelody;
  model: string;
}

export function userContent(imageDataUrl: string, crops: readonly string[]): unknown[] {
  const text =
    crops.length === 0
      ? "Transcribe the melody of this song."
      : `Transcribe the melody of this song. The first image is the whole page. The next ${crops.length} images ` +
        "are overlapping horizontal strips of the same page, top to bottom, enlarged so you can read every notehead " +
        "exactly. Read the notes from the strips and use the whole page for order and layout. A staff cut by a strip " +
        "edge is complete in the neighbouring strip, and notes seen in two strips are the same notes: write them once.";
  return [
    { type: "text", text },
    { type: "image_url", image_url: { url: imageDataUrl } },
    ...crops.map((url) => ({ type: "image_url", image_url: { url } })),
  ];
}

export async function recognizeWithModel(
  apiKey: string,
  model: string,
  imageDataUrl: string,
  crops: readonly string[],
  referer: string,
  effort?: string,
  onAnswer?: (spent: Spent) => void,
  providers?: readonly string[],
): Promise<RecognizeResult> {
  const started = Date.now();
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": referer,
      "X-Title": "Zahraj noty",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: PROMPT },
        { role: "user", content: userContent(imageDataUrl, crops) },
      ],
      max_tokens: MAX_OUTPUT_TOKENS,
      ...(effort ? { reasoning: { effort } } : {}),
      response_format: { type: "json_schema", json_schema: { name: "melody", strict: true, schema: MELODY_SCHEMA } },
      provider: { ...(providers ? { only: providers } : {}), zdr: true, data_collection: "deny", require_parameters: true },
      usage: { include: true },
    }),
  });
  const body = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: { cost?: number; completion_tokens?: number };
    error?: { message?: string };
  } | null;
  if (res.status === 402 || (res.status === 403 && /limit/i.test(body?.error?.message ?? ""))) {
    throw new BudgetError(`OpenRouter ${res.status}: ${body?.error?.message ?? ""}`);
  }
  if (!res.ok || !body) throw new Error(`OpenRouter ${res.status}: ${body?.error?.message ?? "no answer"}`);
  const spent: Spent = {
    costUsd: typeof body.usage?.cost === "number" ? body.usage.cost : null,
    outputTokens: body.usage?.completion_tokens ?? null,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
  onAnswer?.(spent);
  if (body.choices?.[0]?.finish_reason === "length") throw new TooLongError("the melody is too long to read in one go");
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("the model gave no answer");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    throw new Error("the model's answer is not JSON");
  }
  return { melody: validateMelody(parsed), model, ...spent };
}

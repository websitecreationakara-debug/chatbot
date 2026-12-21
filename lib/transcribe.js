const ELEVENLABS_API_URL = "https://api.elevenlabs.io/v1/speech-to-text";

export async function transcribeVoiceNote(buffer, filename = "voice.ogg") {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    throw new Error("ELEVENLABS_API_KEY not set");
  }

  const form = new FormData();
  form.append("model_id", "scribe_v1");
  form.append("file", new Blob([buffer]), filename);

  const res = await fetch(ELEVENLABS_API_URL, {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`ElevenLabs transcription failed: ${JSON.stringify(data)}`);
  }

  return { text: data.text, languageCode: data.language_code };
}

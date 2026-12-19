import fs from "fs";
import { parseAudioVoiceNote } from "../src/ai/parsers/audio.parser.js";

// Jalankan: npx tsx scripts/test-audio.ts <path file audio>
async function test() {
  const audioPath = process.argv[2];
  if (!audioPath) {
    console.error("Usage: npx tsx scripts/test-audio.ts <path-to-audio-file>");
    process.exitCode = 1;
    return;
  }

  const audioBuffer = fs.readFileSync(audioPath);
  console.log("Audio buffer size:", audioBuffer.length);

  const result = await parseAudioVoiceNote(audioBuffer, "audio/ogg");
  console.log("Audio parse result:", JSON.stringify(result, null, 2));
}

test().catch(console.error);

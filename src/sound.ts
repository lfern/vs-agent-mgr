import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';

type Beep = { hz: number; ms: number };

const SOUNDS: Record<'done' | 'attention', Beep[]> = {
  done: [{ hz: 1000, ms: 800 }],
  attention: [{ hz: 800, ms: 400 }, { hz: 0, ms: 200 }, { hz: 800, ms: 400 }],
};

/** Beeps through Windows on WSL and through the system's audio player on Linux. */
export async function playSound(kind: 'done' | 'attention', storage: string): Promise<void> {
  if (process.env.WSL_DISTRO_NAME) {
    const script = SOUNDS[kind]
      .map(({ hz, ms }) => (hz ? `[console]::beep(${hz},${ms})` : `Start-Sleep -Milliseconds ${ms}`))
      .join('; ');
    if (await succeeds('powershell.exe', ['-NoProfile', '-c', script])) return;
  }
  const file = path.join(storage, `${kind}.wav`);
  await writeFile(file, wav(SOUNDS[kind]));
  for (const player of ['pw-play', 'paplay', 'aplay']) {
    if (await succeeds(player, [file])) return;
  }
}

function succeeds(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000 }, (error) => resolve(!error));
  });
}

/** 16-bit mono WAV. */
export function wav(beeps: Beep[], rate = 22_050): Buffer {
  const samples = beeps.flatMap(({ hz, ms }) =>
    Array.from({ length: Math.round((rate * ms) / 1000) }, (_, i) =>
      Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000),
    ),
  );
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + samples.length * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); // PCM
  data.writeUInt16LE(1, 22); // channels
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, i) => data.writeInt16LE(sample, 44 + i * 2));
  return data;
}

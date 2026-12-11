#!/usr/bin/env python3
"""Synthesises the website's three interface sounds and the music under the promo video.

Everything is made here from sine waves and filtered noise, so there is no third-party audio and no licence to track.
Needs numpy and ffmpeg.

    python3 scripts/media/audio.py sfx site/assets/audio
    python3 scripts/media/audio.py music out.wav --seconds 27 --cue unlock@5.1 --cue copy@11.2 --cue sync@16
"""

from __future__ import annotations

import argparse
import math
import pathlib
import subprocess
import sys
import tempfile
import wave

import numpy as np

RATE = 44100


def times(seconds: float) -> np.ndarray:
    return np.arange(int(RATE * seconds)) / RATE


def envelope(n: int, attack: float, decay: float) -> np.ndarray:
    """A quick rise, then an exponential fade."""
    x = np.arange(n) / RATE
    return np.clip(x / attack, 0, 1) * np.exp(-np.maximum(x - attack, 0) / decay)


def lowpass(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    return np.fft.irfft(np.fft.rfft(x) / np.sqrt(1 + (f / cutoff) ** (2 * order)), len(x))


def bell(freq: float, seconds: float, decay: float) -> np.ndarray:
    """A fundamental with two quieter, faster partials: glassy without being shrill."""
    x = times(seconds)
    y = np.sin(2 * np.pi * freq * x) * envelope(len(x), 0.004, decay)
    y += 0.28 * np.sin(2 * np.pi * freq * 2.0 * x) * envelope(len(x), 0.003, decay * 0.55)
    y += 0.10 * np.sin(2 * np.pi * freq * 3.01 * x) * envelope(len(x), 0.002, decay * 0.3)
    return y


def place(buf: np.ndarray, sound: np.ndarray, at: float, gain: float = 1.0, pan: float = 0.0) -> None:
    """Mix a mono sound into a stereo buffer, `at` seconds in. pan: -1 left, 1 right."""
    i = int(at * RATE)
    n = min(len(sound), len(buf) - i)
    if n <= 0:
        return
    angle = (pan + 1) * math.pi / 4
    buf[i : i + n, 0] += sound[:n] * gain * math.cos(angle) * math.sqrt(2)
    buf[i : i + n, 1] += sound[:n] * gain * math.sin(angle) * math.sqrt(2)


def reverb(buf: np.ndarray, seconds: float, wet: float, seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(RATE * seconds)
    size = 1 << (len(buf) + n).bit_length()
    out = np.empty_like(buf)
    for ch in range(2):
        tail = lowpass(rng.standard_normal(n) * np.exp(-times(seconds)[:n] / (seconds / 4)), 4500)
        tail /= np.sqrt(np.sum(tail**2))
        echo = np.fft.irfft(np.fft.rfft(buf[:, ch], size) * np.fft.rfft(tail, size), size)[: len(buf)]
        out[:, ch] = (1 - wet) * buf[:, ch] + wet * echo
    return out


def normalise(buf: np.ndarray, peak_db: float) -> np.ndarray:
    return buf / np.max(np.abs(buf)) * 10 ** (peak_db / 20)


def fade(buf: np.ndarray, in_s: float, out_s: float) -> np.ndarray:
    n = len(buf)
    ramp = np.ones(n)
    a, b = int(in_s * RATE), int(out_s * RATE)
    if a:
        ramp[:a] = np.linspace(0, 1, a)
    if b:
        ramp[-b:] *= np.linspace(1, 0, b) ** 1.5
    return buf * ramp[:, None]


# ------------------------------------------------------------------------------------------------ interface sounds
def unlock() -> np.ndarray:
    """A soft bolt, then three notes opening upwards (E5, B5, E6)."""
    buf = np.zeros((int(RATE * 1.15), 2))
    x = times(0.12)
    place(buf, np.sin(2 * np.pi * (150 * x - 320 * x**2)) * envelope(len(x), 0.002, 0.028), 0.0, 0.7)
    for i, (freq, pan) in enumerate([(659.25, -0.35), (987.77, 0.0), (1318.51, 0.35)]):
        place(buf, bell(freq, 1.0, 0.24), 0.055 + i * 0.075, 0.5, pan)
    return fade(normalise(reverb(buf, 0.8, 0.18), -8), 0, 0.2)


def copy() -> np.ndarray:
    """A small tactile click: down, then a lighter release."""
    rng = np.random.default_rng(3)
    buf = np.zeros((int(RATE * 0.11), 2))
    for at, freq, gain in [(0.004, 1850.0, 1.0), (0.046, 2450.0, 0.45)]:
        noise = rng.standard_normal(int(RATE * 0.012))
        noise -= lowpass(noise, 2500)
        place(buf, noise * envelope(len(noise), 0.0004, 0.0022), at, 0.28 * gain)
        x = times(0.04)
        place(buf, np.sin(2 * np.pi * freq * x) * envelope(len(x), 0.0006, 0.0075), at, 0.7 * gain)
    return fade(normalise(buf, -10), 0, 0.01)


def sync() -> np.ndarray:
    """A breath of air, then two notes going up (G5, D6): sent and arrived."""
    rng = np.random.default_rng(11)
    buf = np.zeros((int(RATE * 0.8), 2))
    air = lowpass(rng.standard_normal(int(RATE * 0.32)), 1700)
    place(buf, air * np.sin(np.linspace(0, np.pi, len(air))) ** 2, 0.0, 0.22)
    place(buf, bell(783.99, 0.55, 0.14), 0.09, 0.55, -0.2)
    place(buf, bell(1174.66, 0.6, 0.18), 0.22, 0.6, 0.2)
    return fade(normalise(reverb(buf, 0.6, 0.2), -9), 0, 0.15)


SOUNDS = {"unlock": unlock, "copy": copy, "sync": sync}


# ------------------------------------------------------------------------------------------------ music
def hz(midi: int) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


# Am9, Fmaj7, Cmaj7, G6, and Am9 again to come home. (bass note, pad notes)
CHORDS = [
    (45, [57, 60, 64, 67, 71]),
    (41, [53, 57, 60, 64, 69]),
    (48, [55, 59, 60, 64, 67]),
    (43, [55, 59, 62, 64, 71]),
    (45, [57, 60, 64, 71, 72]),
]
BEAT = 60 / 84


def pad_note(freq: float, seconds: float) -> np.ndarray:
    x = times(seconds)
    y = np.zeros(len(x))
    for detune in (0.9982, 1.0, 1.0021):
        for k in range(1, 6):
            y += np.sin(2 * np.pi * freq * detune * k * x + k) / k**1.9
    rise = np.clip(x / 1.1, 0, 1)
    fall = np.clip((seconds - x) / 1.4, 0, 1)
    return y * rise * fall / 3


def music(seconds: float) -> np.ndarray:
    n = int(RATE * seconds)
    pad = np.zeros((n, 2))
    top = np.zeros((n, 2))
    length = seconds / len(CHORDS)
    for c, (bass, notes) in enumerate(CHORDS):
        start = c * length
        span = length + 1.2  # each chord rings into the next
        for i, note in enumerate(notes):
            place(pad, pad_note(hz(note), span), start, 0.12, (-0.5, -0.2, 0.1, 0.3, 0.55)[i])
        x = times(span)
        low = np.sin(2 * np.pi * hz(bass) * x) * np.clip(x / 0.5, 0, 1) * np.clip((span - x) / 1.2, 0, 1)
        place(pad, low, start, 0.2)
    for ch in range(2):
        pad[:, ch] = lowpass(pad[:, ch], 1900)

    # a quiet arpeggio and a soft pulse, resting at the beginning and the end
    pattern = [0, 2, 4, 1, 3, 2, 4, 3]
    step = 0
    at = 3.2
    while at < seconds - 3.2:
        _, notes = CHORDS[min(int(at / length), len(CHORDS) - 1)]
        note = notes[pattern[step % len(pattern)]] + 12
        place(top, bell(hz(note), 0.7, 0.16), at, 0.075 if step % 2 == 0 else 0.05, 0.45 if step % 2 else -0.45)
        if step % 2 == 0:
            x = times(0.22)
            thud = np.sin(2 * np.pi * (78 * x - 85 * x**2)) * envelope(len(x), 0.006, 0.06)
            place(top, thud, at, 0.17)
        at += BEAT / 2
        step += 1
    return fade(normalise(reverb(pad + top, 2.2, 0.3), -11), 1.0, 2.6)


# ------------------------------------------------------------------------------------------------ output
def write_wav(path: pathlib.Path, buf: np.ndarray) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(buf, -1, 1) * 32767).astype("<i2").tobytes())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="what", required=True)
    sfx = sub.add_parser("sfx", help="write unlock.mp3, copy.mp3 and sync.mp3")
    sfx.add_argument("folder", type=pathlib.Path)
    song = sub.add_parser("music", help="write the promo music as WAV, with interface sounds at the given times")
    song.add_argument("wav", type=pathlib.Path)
    song.add_argument("--seconds", type=float, required=True)
    song.add_argument("--cue", action="append", default=[], metavar="NAME@SECONDS")
    args = parser.parse_args()

    if args.what == "sfx":
        args.folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            for name, make in SOUNDS.items():
                wav = pathlib.Path(tmp) / f"{name}.wav"
                write_wav(wav, make())
                out = args.folder / f"{name}.mp3"
                subprocess.run(
                    ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-map_metadata", "-1",
                     "-c:a", "libmp3lame", "-q:a", "3", str(out)],
                    check=True,
                )
                print(f"wrote {out}")
        return 0

    mix = music(args.seconds)
    for cue in args.cue:
        name, _, at = cue.partition("@")
        if name not in SOUNDS or not at:
            parser.error(f"bad --cue {cue!r}")
        sound = SOUNDS[name]() * 1.1
        i = int(float(at) * RATE)
        k = max(0, min(len(sound), len(mix) - i))
        mix[i : i + k] += sound[:k]
    write_wav(args.wav, mix)
    print(f"wrote {args.wav}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

# The rg CLI: the fastest loop for a game

A game in Sliqtly Games is a RangerGames folder, so it also runs on a computer with the
engine's command-line tool `rg` (RangerGames `crates/rg_cli`, docs/cli.md in
github.com/terotests/RangerGames). Use it when you work in a checkout or on a computer
with the repository: it is much faster than preview + screenshot_game, and its pictures
are the phone's own GL drawing (shaders, textures, normal maps, shadows, particles,
blur), not the screenshot tool's sorted polygons.

```sh
git clone https://github.com/terotests/RangerGames && cd RangerGames
scripts/setup.sh && cargo build --release -p rg_cli      # → target/release/rg, about 1 min
# Linux / cloud: apt install libegl1 libgles2 libegl-mesa0 libgl1-mesa-dri fonts-noto-color-emoji
# macOS: uses ANGLE (Metal, the real GPU) from VS Code, Cursor or the Android emulator
```

| Command | Use |
| --- | --- |
| `rg new <dir> <id> [name]` | a game that runs at once, with AGENTS.md / CLAUDE.md |
| `rg check <dir> <id>` | starts it and runs 3 s with taps: a syntax error with its line; a run-time error with the lines that name what is missing |
| `rg shot <dir> <id> --at 2 --out a.png` | the frame at 2 s as a PNG, plus engine and GL frame times |
| `rg shot … --at 0.5,1,2,4 --sheet` | several moments in one picture: motion and animation at one look |
| `rg shot … --tap 180,400@1 --key ArrowUp@2 --set level=3` | input at given seconds; `--set k=v` is what `rg.load(k)` returns |
| `rg shot … --bench 120 --json` | fps after the last moment, machine-readable |
| `rg compare a.png b.png --out d.png` | how much changed and where (a check that a refactor changed nothing) |

## For the most speed

1. **One change, one check, one look.** After each edit: `rg check`, then `rg shot` of the
   moment the change is about, and look at the PNG. A shot takes under a second (a 1280 × 660
   3D city: about 1 s on a Mac, 3 s in the cloud).
2. **Jump straight to the scene.** Give the game a switch it reads with `rg.load` (a level,
   a camera, a freeze: `const Q = rg.load("Q", {})`) and use `--set Q='{"level":3}'` instead
   of tapping through menus. Keep the switches in the game; they cost nothing on the phone.
3. **Use `--sheet` for anything that moves**; a single still hides timing bugs.
4. **Use `rg compare`** before and after a refactor or an engine bump: 0 % changed is the proof.
5. **Determinism:** time is fixed 1/60 s steps and `rg.random` is seeded, so the same command
   gives the same picture. Use `rg.random`, not `Math.random`, and the game's `dt`, not the clock.
6. **Times:** in the cloud the GL is software (llvmpipe): the picture is right, its GL times
   are not. Frame times that matter come from a Mac (`--bench`) or the phone.
7. **Then** upload with `write_files` and try the preview on a phone: sound, speech,
   vibration and touch feel are not in the CLI.

Not drawn by the CLI: globes (`rg.three("planet")`) and liquid splats; flags show as letters.

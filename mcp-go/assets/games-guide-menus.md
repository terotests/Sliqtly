# Screens and menus

A game is one `view()` that returns the whole screen every frame, so a menu is not a page of its
own: keep which screen is showing in a variable and draw that one. The example `muistipeli`
(games_guide topic `example:muistipeli`) does all of this in about 200 lines.

## Which screen

```tsx
type Screen = "menu" | "game" | "done";
let screen: Screen = "menu";

function view() {
  if (screen === "menu") return Menu();
  return Game();             // the results panel is drawn over the game (below)
}
```

Change the screen in a handler, with a sound, and set up what the new screen needs there:

```tsx
function start(level: number) {
  mode = level;
  cards = deal(level);
  screen = "game";
  rg.sound("whoosh");
}
```

## A start menu

Big buttons, one per way to play, an emoji or picture that says what it is, the title on top.
Give every button an `id`: `play_game` and `inspect_game` can tap it by id or by its text.

```tsx
function Menu() {
  return (
    <div className="screen menu">
      <div className="title">Muistipeli</div>
      <div className="btn" id="alone" onClick={() => start(0)}>🙂 Yksin</div>
      <div className="btn alt" id="vsphone" onClick={() => start(2)}>📱 Puhelinta vastaan</div>
      <div className="btn alt2" id="vsfriend" onClick={() => start(1)}>👫 Kaverin kanssa</div>
    </div>
  );
}
```

```css
.menu { align-items: center; padding-top: 44px; }
.btn { width: 260px; height: 58px; margin-top: 14px; border-radius: 29px; background-color: #e76f51;
  color: #fff; font-size: 21px; font-weight: 700; align-items: center; justify-content: center; }
```

## Choosing a level or a size

A row of chips; the chosen one has its own class. Save the choice so the next game starts with it:

```tsx
let size = 1;
function init() { size = rg.load("size", 1); }
const chip = (i: number) =>
  <div className={size === i ? "chip on" : "chip"} id={"size" + i}
       onClick={() => { size = i; rg.save("size", i); rg.sound("click"); }}>{String(SIZES[i])}</div>;
// in Menu(): <div className="chips">{chip(0)}{chip(1)}{chip(2)}</div>
```

Levels that open one by one: keep the highest reached with `rg.save("level", n)` and draw the
later ones locked (a 🔒, `opacity: 0.4`, no `onClick`).

## Two players, or the phone

- **Taking turns** on one phone: a `turn` variable, each player's score in a pill at the top, the
  one whose turn it is highlighted.
- **Facing each other** (the phone flat on the table): split the screen in two halves and turn the
  top one with `transform: rotate(180deg)`; `onPointerDown(x, y)` tells the halves apart by
  `y < height / 2`. The example `nappikisa` is exactly this.
- **Against the phone**: on its turn, count time in `tick` and make its move after a short pause
  (about 0.8 s) so a child can see it; let it make mistakes on purpose.

## The end of a round

Draw a panel over the game rather than a new screen, so the finished board stays visible.
Celebrate first and show the panel a moment later:

```tsx
let over = false, overClock = 0;
function tick(dt: number) { if (over) overClock += dt; }
function finish() { over = true; overClock = 0; rg.celebrate(width / 2, 300, { big: true }); }

// in Game():
if (over && overClock > 1) kids.push(
  <div className="panel" style={{ left: (width - 280) / 2, top: 200 }}>
    <div className="ptitle">Valmis! 🎉</div>
    <div className="btn" id="again" onClick={() => start(mode)}>Uudestaan!</div>
    <div className="btn back" id="menu" onClick={() => { screen = "menu"; rg.sound("click"); }}>← Takaisin</div>
  </div>);
```

## Back and close

- `onBack()` is Android's back button: from the game go back to the game's own menu.
- The engine draws ✕ in the top right corner; it starts the game again at its first page (its
  menu). Leave room for it, or move it with `rg.closeButton = "left"` (or `"none"` when the game
  has its own way back).
- A game played from a shared link has no menu of other games around it, so a "back to the menu
  of games" button (`rg.exit()`) does nothing there: leave it out.

## Keeping progress

`rg.save(key, value)` and `rg.load(key, fallback)` keep JSON values on the device: the chosen
size or level, the best score (`if (!best || tries < best) rg.save("best", tries)`), stickers
collected. Show a best score in the menu or the results panel; it gives a reason to play again.

## A game-like look

A flat coloured box reads as a web form. Make buttons, titles and panels look like a game's with
what the engine paints (all checked on its GL renderer):

- **Gradient**: `gradient-from: #a6e86a; gradient-to: #34a82a;` (top to bottom; `gradient-dir: 1`
  left to right). `linear-gradient()` does nothing.
- **Rim**: `border-width: 3px; border-color: #ffffff;`
- **Lip** under a button (it looks pressable): `shadow-radius: 0px; shadow-offset-y: 6px;
  shadow-color: #1f7a1a;` (the base colour ~40 % darker). With a radius and no offset it is a glow.
  `box-shadow` and `border-bottom` do nothing.
- **Gloss**: a child `<div className="gloss" />` first in the button: `position: absolute;
  left: 6%; top: 4px; width: 88%; height: 36%; border-radius: 12px;
  background-color: rgba(255,255,255,0.32);`
- **Text shadow**: there is no `text-shadow`; put a darker copy of the text first, absolute,
  3 px lower (`.tsh { position: absolute; left: 0px; top: 3px; width: 100%; text-align: center; }`).
- **Ribbon title on a panel's edge**: a wrapper holds the panel (`margin-top: 26px`) and, after it,
  the ribbon (`position: absolute; top: 0px`). Negative offsets are ignored, and a parent's
  padding moves its absolute children too.
- No descendant selectors (`.panel .title`): give each element its own class, or put size and
  colours inline. Use `font-weight: bold`.

```tsx
const T = (s: string, size = 24) => <div className="tx">
  <div className="tsh" style={{ fontSize: size }}>{s}</div><div className="tfg" style={{ fontSize: size }}>{s}</div></div>;
// <div className="gb green" id="play" onClick={play}><div className="gloss" />{T("▶ Pelaa", 28)}</div>
```

```css
.tx { align-items: center; }
.tsh { position: absolute; left: 0px; top: 3px; width: 100%; text-align: center; font-weight: bold; color: rgba(0,25,40,0.7); }
.tfg { text-align: center; font-weight: bold; color: #ffffff; }
.gb { width: 240px; height: 62px; margin-top: 12px; border-radius: 24px; border-width: 3px; border-color: #ffffff;
  align-items: center; justify-content: center; shadow-radius: 0px; shadow-offset-y: 6px; }
.gloss { position: absolute; left: 6%; top: 4px; width: 88%; height: 36%; border-radius: 12px; background-color: rgba(255,255,255,0.32); }
.green  { gradient-from: #6fcf3a; gradient-to: #1f8a1c; shadow-color: #135c12; }
.blue   { gradient-from: #52b4f5; gradient-to: #1a64c8; shadow-color: #123f82; }
.orange { gradient-from: #ffad3a; gradient-to: #e0680a; shadow-color: #8e4006; }
.red    { gradient-from: #ff7a66; gradient-to: #c8301f; shadow-color: #7a1a10; }
.panel { margin-top: 26px; padding: 44px 20px 24px 20px; border-radius: 30px; border-width: 6px; border-color: #2a8fd8;
  gradient-from: #fff8e4; gradient-to: #f2deb0; align-items: center; shadow-color: rgba(0,0,0,0.45); shadow-radius: 12px; shadow-offset-y: 8px; }
```

White text needs a dark enough button and a strong shadow (as above). Big score numbers get no
offset shadow, only one solid colour (dark on a light panel, gold on a dark one).

Pick one style per game and use it on every screen: **glossy cartoon** (cream card, blue frame,
candy buttons) for most games; **wood and gold** (brown gradient, gold frame and buttons, dark
brown text) for adventure and board games; **space glass** (deep blue panel, cyan rim with a glow,
violet buttons) for space. Green = play, blue = menu, orange = choice, red = back or no. Keep the
game's world visible behind the menu, the title as a plaque (gradient, rim, lip), the main button
64–70 px high. RangerGames' docs/menus.md has all three styles as an example game.

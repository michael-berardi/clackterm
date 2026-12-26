// Runs in the page of a headless ClackTerm (window.sh): real shells, real frames, real painting.
// A headless page counts as hidden and gets no animation frames. Here it is to work as on screen.
Object.defineProperty(document, "hidden", { get: () => false });
window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 8);
window.cancelAnimationFrame = clearTimeout;
document.dispatchEvent(new Event("visibilitychange"));

const app = window.clackterm;
const wait = async (what, test) => {
  for (let i = 0; i < 800; i++) {
    const value = await test();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`never happened: ${what}; on screen:\n${(app.state().lines ?? []).join("\n").trimEnd()}`);
};
const screen = () => app.state().lines.join("\n");
const equal = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const key = (key, more = {}) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true, ...more }));
const shell = async (line, result) => {
  app.type(`${line}\r`);
  if (result) await wait(result, () => screen().includes(result));
};

await wait("a shell", () => app.state().tabs[0]?.panes[0]);
await shell("cd /tmp; PS1='$ '; clear; echo $((40+2))-$TERM_PROGRAM-$COLORTERM", "42-ClackTerm-truecolor");

// History, and the way back down.
await shell("seq 1 3000", "\n3000");
equal("offset", app.state().viewport.viewportOffset, 0);
await app.run("top");
await wait("the top", () => app.state().viewport.viewportOffset > 2900);
const pill = document.querySelector(".pane[data-active] .clackterm-jump");
equal("pill", pill.style.display, "block");
const held = app.state().lines;
await bezel.invoke("native.term.write", { id: app.state().tabs[0].activePane, data: "echo behind the scenes\r" });
await new Promise((r) => setTimeout(r, 200));
equal("reading position", app.state().lines, held);
pill.click();
await wait("the bottom", () => app.state().viewport.viewportOffset === 0 && screen().includes("\nbehind the scenes"));
await app.run("top");
await wait("the top again", () => app.state().viewport.viewportOffset > 2900);
key("ArrowDown");
await wait("cmd-down", () => app.state().viewport.viewportOffset === 0 && pill.style.display === "none");
await app.run("top");
await wait("the top once more", () => app.state().viewport.viewportOffset > 2900);
document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
await wait("typing goes to the bottom", () => app.state().viewport.viewportOffset === 0);
app.type("\x15");

// Find goes to the native engine.
await app.run("find");
const query = document.getElementById("query");
query.value = "1234";
query.dispatchEvent(new Event("input"));
await wait("a match", () => app.state().find.count === "1 of 1" && app.state().find.marks === 1 && screen().includes("1234"));
query.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
equal("find", app.state().find, null);

// Clear leaves the prompt and nothing else.
await app.run("clear");
await wait("clear", () => app.state().viewport.scrollbackLen === 0 && screen().trim() === "$");

// Panes and tabs. The pane that loses the focus is told so (mode 1004), and so draws a hollow cursor.
await shell("printf '\\033[?1004h'; cat -v", "cat -v");
const first = app.state().tabs[0].activePane;
await app.run("split-right");
await wait("a second pane", () => app.state().tabs[0].panes.length === 2 && app.state().tabs[0].panes[1]);
await shell("pwd", "/tmp");
await app.run("previous-pane");
equal("the first pane", app.state().tabs[0].activePane, first);
await wait("news of the lost focus", () => screen().includes("^[[O"));
app.type("\x03");
await shell("printf '\\033[?1004l'; clear");
await wait("a clean first pane", () => screen().trim() === "$");
await app.run("next-pane");
await app.run("split-down");
await wait("a third pane", () => app.state().tabs[0].panes[2]);
const third = app.state().tabs[0].activePane;
key("ArrowUp", { altKey: true });
equal("focus up", app.state().tabs[0].activePane, app.state().tabs[0].panes[1]);
key("ArrowLeft", { altKey: true });
equal("focus left", app.state().tabs[0].activePane, app.state().tabs[0].panes[0]);
await app.run("new-tab");
await wait("a second tab", () => app.state().tabs[1]?.panes[0]);
await shell("printf '\\033]2;my title\\007'; sleep 0.5", "sleep");
await wait("a title", () => app.state().tabs[1].label === "my title");
key("1");
equal("cmd-1", app.state().tabs[0].active, true);
await wait("text after switching", () => screen().trim() === "$");
key("2");
app.type("exit\r");
await wait("exit closes the tab", () => app.state().tabs.length === 1);
equal("third pane is there", app.state().tabs[0].panes.includes(third), true);
await app.run("close");
equal("two panes", app.state().tabs[0].panes.length, 2);
await wait("the others take the room", () => app.state().viewport.cols > 100);
await wait("closed shells are gone", async () => (await bezel.invoke("native.term.list")).length === 2);

// A shell that ends elsewhere leaves the keyboard where it was.
const kept = app.state().tabs[0].activePane;
const ends = app.state().tabs[0].panes.find((id) => id !== kept);
await bezel.invoke("native.term.write", { id: ends, data: "exit\r" });
await wait("one pane", () => app.state().tabs[0].panes.length === 1);
equal("active pane", app.state().tabs[0].activePane, kept);
equal("keyboard", document.querySelector(".pane[data-active]").contains(document.activeElement), true);

// The terminal lets the glass of the window through, more or less of it.
const clear = () => {
  const canvas = document.querySelector(".pane[data-active] canvas");
  return canvas.getContext("2d").getImageData(canvas.width - 2, canvas.height - 2, 1, 1).data[3] === 0;
};
const tint = () => getComputedStyle(document.body).backgroundColor;
await wait("a clear canvas", clear);
const glass = app.state().opacity;
equal("glass", glass >= 72 && glass < 100 && tint() !== "rgb(0, 0, 0)", true);
await app.run("settings");
const looks = document.getElementById("looks");
equal("appearance", [looks.hidden, document.activeElement.dataset.theme], [false, app.state().theme]);
const slider = document.getElementById("opacity");
slider.value = "100";
slider.dispatchEvent(new Event("input"));
equal("solid", [app.state().opacity, document.getElementById("opaque").textContent], [100, "100%"]);
await app.run("theme:solarized-dark");
equal("each theme has its own opacity", app.state().opacity < 100, true);
await app.run("theme:pareto-dark");
equal("the opacity is kept", app.state().opacity, 100);
slider.value = String(glass);
slider.dispatchEvent(new Event("input"));
key("Escape", { metaKey: false });
equal("closed appearance", [looks.hidden, document.querySelector(".pane[data-active]").contains(document.activeElement)], [true, true]);

// Themes and size.
await app.run("theme:pareto-light");
equal("theme", [app.state().theme, getComputedStyle(document.documentElement).getPropertyValue("--bg")], ["pareto-light", "#ffffff"]);
await app.run("theme:pareto-dark");
const { cols } = app.state().viewport;
key("=");
key("=");
key("=");
await wait("fewer columns", () => app.state().viewport.cols < cols);
await app.run("zoom-reset");
await wait("columns are back", () => app.state().viewport.cols === cols);
return "window: all passed";

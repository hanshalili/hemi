// The small pieces that the app's scripts draw the page with.

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const BIN = "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13";
export const BOOKMARK = "M7 4h10v16l-5-4-5 4z";
export const LENS = "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13M15.5 15.5L20 20";
export const PEN = "M5 19l1-4L16 5l3 3L9 18zM14 7l3 3";
export const TICK = "M5 12.5l4.5 4.5L19 7.5";
export function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

// A button with words on it.
export function press(label, act, className = "button button-small") {
  const button = element("button", className, label);
  button.type = "button";
  button.addEventListener("click", act);
  return button;
}

// A small round button with a picture on it.
export function tool(label, path, act) {
  const button = press("", act, "icon-button turn-tool");
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(path));
  return button;
}

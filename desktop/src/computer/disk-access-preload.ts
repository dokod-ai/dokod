import { ipcRenderer } from "electron";

window.addEventListener("DOMContentLoaded", () => {
  const item = document.getElementById("bundle")!;
  ipcRenderer.on("icon", (_, data: string) => {
    (document.getElementById("icon") as HTMLImageElement).src = data;
  });
  let words: Readonly<Record<string, string>> = {};
  const status = document.getElementById("status")!;
  const show = () => {
    document.querySelectorAll<HTMLElement>("[data-text]").forEach(element => {
      element.textContent = words[element.dataset.text!]!;
    });
    // Sentences wrap differently in every language; the window fits them.
    ipcRenderer.send("height", document.body.offsetHeight);
  };
  ipcRenderer.on("text", (_, lang: string, next: typeof words) => {
    document.documentElement.lang = lang;
    words = next;
    show();
  });
  ipcRenderer.on("settings-unavailable", () => {
    status.dataset.text = "openManually";
    show();
  });
  item.addEventListener("dragstart", event => {
    event.preventDefault();
    document.querySelector("li.active")!.classList.remove("active");
    document.querySelector("li:last-child")!.classList.add("active");
    ipcRenderer.send("drag");
  });
  for (const action of ["settings", "reveal", "cancel"]) {
    document.getElementById(action)!.onclick = () => ipcRenderer.send(action);
  }
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") ipcRenderer.send("cancel");
  });
});

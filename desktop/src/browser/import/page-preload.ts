import { ipcRenderer } from "electron";

/**
 * Explicit user-gesture autofill for logins imported from another browser.
 *
 * Security rule (P0-1): NEVER silently autofill on DOMContentLoaded / load /
 * MutationObserver — an agent driving the shared persistent partition could
 * navigate to a saved login page and read the plaintext password out of the
 * DOM. Autofill runs ONLY when the main process explicitly sends
 * `browser:trigger-autofill` in response to a verified human gesture while the
 * tab is NOT under agent control.
 */
interface Credential {
  readonly username: string;
  readonly password: string;
}

function setNativeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function isFillable(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly) return false;
  const type = (input.getAttribute("type") || "text").toLowerCase();
  if (type !== "password" && type !== "text" && type !== "email" && type !== "tel" && type !== "") {
    return false;
  }
  return input.getClientRects().length > 0;
}

function fillablePasswordInputs(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]')).filter(isFillable);
}

function usernameInput(form: ParentNode, password: HTMLInputElement): HTMLInputElement | null {
  const inputs = Array.from(form.querySelectorAll<HTMLInputElement>("input")).filter(isFillable);
  const explicit = inputs.find((input) => {
    const autocomplete = (input.getAttribute("autocomplete") || "").toLowerCase();
    return autocomplete.includes("username") || autocomplete.includes("email") || input.type === "email";
  });
  if (explicit) return explicit;
  const preceding = inputs.filter(
    (input) =>
      input !== password &&
      (input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  return preceding[preceding.length - 1] ?? null;
}

function fill(credential: Credential): void {
  const passwords = fillablePasswordInputs();
  // Two password fields is a registration or password-change form; filling it
  // would type a saved password into a form that is asking for a new one.
  if (passwords.length !== 1) return;
  const password = passwords[0]!;
  if (password.value !== "") return;
  const username = usernameInput(password.form ?? document, password);
  if (username && username.value === "") setNativeValue(username, credential.username);
  setNativeValue(password, credential.password);
}

let inFlight = false;

ipcRenderer.on("browser:trigger-autofill", () => {
  if (inFlight) return;
  if (!/^https?:$/u.test(window.location.protocol)) return;
  const passwords = fillablePasswordInputs();
  if (passwords.length !== 1 || passwords[0]!.value !== "") return;
  inFlight = true;
  void ipcRenderer
    .invoke("browser:autofill-for", { origin: window.location.origin })
    .then((found: Credential | null) => {
      if (found && typeof found.username === "string" && typeof found.password === "string") {
        fill(found);
      }
    })
    .catch(() => {})
    .finally(() => {
      inFlight = false;
    });
});

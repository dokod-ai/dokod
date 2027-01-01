import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Interaction } from "./models.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) return { url: "data:text/javascript,export const t = (key) => key;", shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      if (existsSync(fileURLToPath(`${base.href}.ts`))) {
        return { url: pathToFileURL(fileURLToPath(`${base.href}.ts`)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { interactionReceipts, interactionView, projectSettledInteractions, voiceRequestWorks } = await import("./interaction.ts");

function question(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: "ask-1",
    threadId: "thread-1",
    runId: "run-1",
    requestId: "request-1",
    status: "answered",
    openedAtUnixMs: "2000",
    form: {
      kind: "INTERACTION_KIND_QUESTION",
      title: "",
      options: [],
      questions: [
        {
          id: "q1",
          title: "Which window?",
          options: [
            { id: "day", label: "Daytime", description: "" },
            { id: "night", label: "Night", description: "" },
          ],
          multiple: false,
          header: "",
          allowFreeText: true,
        },
      ],
      plan: "",
    },
    ...overrides,
  };
}

const message = (ordinal: number, createdAtUnixMs: number, runId = "run-1") => ({
  runId,
  ordinal: String(ordinal),
  createdAtUnixMs: String(createdAtUnixMs),
});

describe("projectSettledInteractions", () => {
  it("places a settled question after what its own Run had written when the Agent asked", () => {
    const [anchor] = projectSettledInteractions(
      [question()],
      [message(1, 1000), message(2, 2000), message(3, 3000), message(9, 1500, "run-2")],
    );
    assert.equal(anchor?.runId, "run-1");
    assert.equal(anchor?.anchorOrdinal, 2);
  });

  it("puts the question at the end of its Run when the time it was asked is unknown", () => {
    const [anchor] = projectSettledInteractions([question({ openedAtUnixMs: undefined })], [message(1, 1000)]);
    assert.equal(anchor?.anchorOrdinal, undefined);
  });

  it("places a question of a voice call, whose Run is not in the conversation, by when it was asked", () => {
    const [anchor] = projectSettledInteractions(
      [question({ runId: "hidden", fromVoiceCall: true })],
      [message(1, 1000), message(2, 2000, "run-2"), message(3, 3000)],
    );
    assert.equal(anchor?.runId, "hidden");
    assert.equal(anchor?.anchorOrdinal, 2);
  });

  it("puts a question of a voice call first when nothing had been said before it", () => {
    const asked = question({ runId: "hidden", fromVoiceCall: true });
    assert.equal(projectSettledInteractions([asked], [])[0]?.anchorOrdinal, 0);
    assert.equal(projectSettledInteractions([asked], [message(4, 9000)])[0]?.anchorOrdinal, 0);
  });

  it("leaves open questions out", () => {
    assert.deepEqual(projectSettledInteractions([question({ status: "pending" })], [message(1, 1000)]), []);
  });
});

describe("voiceRequestWorks", () => {
  const asked = (overrides: Partial<Interaction>) => question({ fromVoiceCall: true, ...overrides });

});

describe("approval options", () => {
  const approval = (...options: [optionId: string, label: string][]): Interaction["form"] => ({
    kind: "INTERACTION_KIND_APPROVAL",
    title: "Run the command?",
    options: options.map(([optionId, label]) => ({ optionId, label })) as unknown as Interaction["form"]["options"],
    questions: [],
    plan: "",
  });
  const labels = (form: Interaction["form"]) => {
    const view = interactionView(form);
    return view.kind === "choice" ? view.options.map((option) => option.label) : [];
  };

});

describe("interactionReceipts", () => {

});

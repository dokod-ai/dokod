/**
 * A custom Workflow is stored as an account Skill whose directory starts with this
 * prefix. The "create Workflow" prompt is the only place that asks for it. This file is
 * the single place that recognizes it, so a backend type field can replace it here.
 */
export const WORKFLOW_DIR_PREFIX = "workflow-";

export function isWorkflowSkill(skill: { readonly dir: string }): boolean {
  return skill.dir.trim().startsWith(WORKFLOW_DIR_PREFIX);
}

/** The Skill's own name, without the Workflow prefix when it was copied from the directory. */
export function accountSkillLabel(skill: {
  readonly dir: string;
  readonly name?: string | null;
}): string {
  const label = skill.name?.trim() || skill.dir.trim();
  return isWorkflowSkill(skill) && label.startsWith(WORKFLOW_DIR_PREFIX)
    ? label.slice(WORKFLOW_DIR_PREFIX.length) || label
    : label;
}

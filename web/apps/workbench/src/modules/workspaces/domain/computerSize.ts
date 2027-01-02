/** A Cloud Computer size dokod publishes (`GET /v1/account/plans`). */
export interface PublishedComputerSize {
  readonly cpuCount: number;
  readonly memoryMib: number;
  readonly weight: number;
  readonly default: boolean;
}

/** What one plan tier allows of a size: its largest size weight, 0 for no limit. */
export interface SizeTier {
  readonly plan: string;
  readonly maxWeight: number;
  readonly diskTotalGib?: number;
}

/** One size the create dialog offers. */
export interface ComputerSizeOption {
  readonly cpuCount: number;
  readonly memoryMib: number;
  readonly memoryGib: number;
  readonly weight: number;
  /** Machine minutes one hour of the computer uses. */
  readonly minutesPerHour: number;
  readonly default: boolean;
  /** The cheapest tier allowing the size when the account's plan does not; "" when the size can be chosen. */
  readonly requiredPlan: string;
  /** Largest account-wide total disk (GiB) among tiers that allow this size; 0 when unknown. */
  readonly diskTotalGib?: number;
  readonly locked: boolean;
}

const allows = (tier: SizeTier, weight: number) => tier.maxWeight <= 0 || weight <= tier.maxWeight;

/**
 * Every published size for an account on `plan`. A size above the plan's largest weight is locked and names the
 * cheapest tier, in published order, that allows it. An unknown plan locks nothing: the server still admits each size.
 */
export function computerSizeOptions(
  sizes: readonly PublishedComputerSize[],
  tiers: readonly SizeTier[],
  plan: string | null | undefined,
): ComputerSizeOption[] {
  const current = tiers.find(tier => tier.plan === plan);
  return sizes.map(size => {
    const locked = !!current && !allows(current, size.weight);
    const allowing = tiers.filter(tier => allows(tier, size.weight));
    const diskTotalGib = allowing.reduce((max, tier) => Math.max(max, tier.diskTotalGib ?? 0), 0);
    return {
      cpuCount: size.cpuCount,
      memoryMib: size.memoryMib,
      memoryGib: size.memoryMib / 1024,
      weight: size.weight,
      minutesPerHour: size.weight * 60,
      default: size.default,
      locked,
      requiredPlan: locked ? (allowing[0]?.plan ?? "") : "",
      diskTotalGib,
    };
  });
}

/** The size the dialog starts on: the published default, otherwise the first size that can be chosen. */
export function initialComputerSize(options: readonly ComputerSizeOption[]): ComputerSizeOption | undefined {
  return options.find(option => option.default && !option.locked) ?? options.find(option => !option.locked);
}

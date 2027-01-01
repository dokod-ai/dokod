import type { CatAvatarPose } from "./catChoreography";
import type { AssistantWorkActivity } from "./states";
import type { CatHeadset } from "./catHeadset";
import type { CatNameCard } from "./catNameCard";
import type { FlowSignal } from "./flowSignal";

interface Frame {
  full: boolean;
  hero: boolean;
  inviting?: boolean;
  pointedControl?: "call" | "settings";
  dark: boolean;
  activity: AssistantWorkActivity;
  signal?: FlowSignal;
  playing: boolean;
  onHomePage?: boolean;
  card?: CatNameCard;
  showing: boolean;
  monitor?: typeof import("./browserDesk").drawBrowserMonitor;
  headset?: CatHeadset;
  wearing: boolean;
  still: boolean;
  reduced: boolean;
  active: boolean;
  size: number;
  /** A coat of `catCoats.js`. Black when left out. */
  coat?: string;
}

export declare class FlowActor {
  constructor(canvas: HTMLCanvasElement, hero: boolean, recall: (byEscape?: boolean) => void, onTrip: (away: boolean) => void, wake: () => void);
  readonly fast: boolean;
  /** Keyboard work including its focus and check transitions. */
  readonly typing: boolean;
  /** Sustained headset, thinking and search scenes. */
  readonly halfRate: boolean;
  /** The final waiting pose ignores the director's repeated listening motion. */
  readonly waiting: boolean;
  /** Whether nothing but the floating of the head is going on in the last drawing. */
  readonly settled: boolean;
  /** Whether the blinks of the director show in the last drawing. */
  readonly blinks: boolean;
  readonly browsing: boolean;
  /** Seconds until a settled cat has floated far enough for the eye to notice. */
  floatsFor(): number;
  /** Moves the clock on by time that passed without a drawing, and counts on from here. */
  advance(seconds: number): void;
  clicked(id: string): void;
  enter(): void;
  recallFromEscape(): void;
  canInvite(): boolean;
  overHead(clientX: number, clientY: number): boolean;
  reply(kind: "invite" | "yes" | "no"): void;
  draw(pose: CatAvatarPose, frame: Frame): void;
  dispose(): void;
}

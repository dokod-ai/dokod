import * as React from "react";

import {
  Undo2,
  Moon,
  Sun,
  Volume2,
  VolumeX,
  WrapText,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  Bot,
  Brain,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleUser,
  CircleX,
  ClipboardList,
  Clock,
  Cloud,
  CodeXml,
  Copy,
  DollarSign,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  Camera,
  File,
  ChartNoAxesCombined,
  FileArchive,
  FileChartColumnIncreasing,
  FileCode,
  FileMusic,
  FileImage,
  FilePlus,
  FileText,
  FileVideo,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  FolderX,
  Forward,
  Funnel,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Globe,
  GripVertical,
  Hammer,
  HardDrive,
  HatGlasses,
  House,
  ImagePlus,
  Inbox,
  Info,
  Keyboard,
  Laptop,
  LayoutGrid,
  LayoutPanelLeft,
  Layers,
  Layers2,
  Link2,
  List,
  ListTodo,
  LogIn,
  LogOut,
  Maximize2,
  MessageSquareText,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Monitor,
  Paperclip,
  PanelLeft,
  PanelRight,
  Pause,
  Phone,
  PictureInPicture2,
  Pin,
  Play,
  Plug,
  Plus,
  Quote,
  RefreshCw,
  Reply,
  RotateCcw,
  RotateCw,
  Search,
  Scale,
  Send,
  Settings,
  SlidersHorizontal,
  Shield,
  SquareActivity,
  SquareMousePointer,
  SquarePen,
  SquareSlash,
  Star,
  SquareTerminal,
  Trash2,
  Upload,
  UserRound,
  Users,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
  createLucideIcon
} from "lucide-react";

import { createLineIcon } from "./lucide-glyph";
import type { IconProps } from "./types";

type SvgIconProps = IconProps & {
  children: React.ReactNode;
  fill?: string;
  stroke?: string;
  viewBox?: string;
};

function SvgIcon({
  children,
  fill = "none",
  size = 18,
  stroke,
  title,
  viewBox = "0 0 24 24",
  ...props
}: SvgIconProps) {
  return (
    <svg
      aria-hidden={title ? undefined : true}
      aria-label={title}
      role={title ? "img" : undefined}
      fill={fill}
      height={size}
      stroke={stroke}
      viewBox={viewBox}
      width={size}
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {children}
    </svg>
  );
}

function FilledPathIcon({
  children,
  ...props
}: IconProps & { children: React.ReactNode }) {
  return (
    <SvgIcon fill="currentColor" {...props}>
      {children}
    </SvgIcon>
  );
}

export const OpenLinkLinedIcon = /*#__PURE__*/ createLineIcon(
  ExternalLink,
  "OpenLinkLinedIcon"
);

// Derived from Figma final (293:1687 custom/hand-bot) normalized directly onto
// Lucide's 24px grid so strokes scale uniformly with createLineIcon.
const HandBotGlyph = createLucideIcon("hand-bot", [
  [
    "path",
    {
      d: "M11 15H13C13.53 15 14.039 14.789 14.414 14.414C14.789 14.039 15 13.53 15 13C15 12.47 14.789 11.961 14.414 11.586C14.039 11.211 13.53 11 13 11H10C9.4 11 8.9 11.2 8.6 11.6L3 17",
      key: "p0"
    }
  ],
  [
    "path",
    {
      d: "M7 21L8.6 19.6C8.9 19.2 9.4 19 10 19H14C15.1 19 16.1 18.6 16.8 17.8L21.4 13.4C21.786 13.036 22.011 12.533 22.026 12.002C22.041 11.471 21.845 10.956 21.48 10.57C21.115 10.184 20.612 9.959 20.082 9.944C19.551 9.929 19.036 10.126 18.65 10.49L14.45 14.39",
      key: "p1"
    }
  ],
  ["path", { d: "M2 16L8 22", key: "p2" }],
  [
    "path",
    {
      d: "M16.5 3H11.5C10.119 3 9 4.119 9 5.5V7.5C9 8.881 10.119 10 11.5 10H16.5C17.881 10 19 8.881 19 7.5V5.5C19 4.119 17.881 3 16.5 3Z",
      key: "p3"
    }
  ],
  ["path", { d: "M14 3V1.5", key: "p4" }],
  ["path", { d: "M12.25 6.25V6.75", key: "p5" }],
  ["path", { d: "M15.75 6.25V6.75", key: "p6" }]
]);

export const HandBotLinedIcon = /*#__PURE__*/ createLineIcon(
  HandBotGlyph,
  "HandBotLinedIcon"
);

/** Arrow entering a chat bubble — hand off an item into the assistant conversation. */
const SendToChatGlyph = createLucideIcon("send-to-chat", [
  [
    "path",
    {
      d: "M4.5 9.5V7a3 3 0 0 1 3-3h10.5a3 3 0 0 1 3 3v7.5a3 3 0 0 1-3 3H11l-4 3v-3H7.5",
      key: "bubble"
    }
  ],
  ["path", { d: "M3 13h8.5", key: "shaft" }],
  ["path", { d: "m8.8 10.3 2.7 2.7-2.7 2.7", key: "head" }]
]);

export const SendToChatLinedIcon = /*#__PURE__*/ createLineIcon(
  SendToChatGlyph,
  "SendToChatLinedIcon"
);

export const PlayIcon = /*#__PURE__*/ createLineIcon(Play, "PlayIcon");
export const PauseIcon = /*#__PURE__*/ createLineIcon(Pause, "PauseIcon");

/** Solid rounded square glyph for stopping generation or running tasks. */
export function StopIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <rect x="4.5" y="4.5" width="15" height="15" rx="2.75" />
    </FilledPathIcon>
  );
}
export const PictureInPictureIcon = /*#__PURE__*/ createLineIcon(
  PictureInPicture2,
  "PictureInPictureIcon"
);

/** Source-derived from Lucide `phone` (ISC). */
export const PhoneLinedIcon = /*#__PURE__*/ createLineIcon(Phone, "PhoneLinedIcon");

export const SendLinedIcon = /*#__PURE__*/ createLineIcon(Send, "SendLinedIcon");

/** Source-derived from Lucide `message-square-text` (ISC). */
export const MessageSquareTextIcon = /*#__PURE__*/ createLineIcon(
  MessageSquareText,
  "MessageSquareTextIcon"
);

const SingleMessageGlyph = createLucideIcon("single-message", [
  ["path", { d: "M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2Z", key: "bubble" }],
  ["path", { d: "m10 9 2.5-2v7", key: "one" }]
]);

export const SingleMessageIcon = /*#__PURE__*/ createLineIcon(
  SingleMessageGlyph,
  "SingleMessageIcon"
);

/** Source-derived from Lucide `reply` (ISC). */
export const ReplyIcon = /*#__PURE__*/ createLineIcon(Reply, "ReplyIcon");

/** Source-derived from Lucide `rotate-ccw` (ISC). */
export const RotateCcwIcon = /*#__PURE__*/ createLineIcon(RotateCcw, "RotateCcwIcon");

export const ArchiveBoxLinedIcon = /*#__PURE__*/ createLineIcon(
  Archive,
  "ArchiveBoxLinedIcon"
);

export const ArchiveRestoreLinedIcon = /*#__PURE__*/ createLineIcon(
  ArchiveRestore,
  "ArchiveRestoreLinedIcon"
);

/** Source-derived from Lucide `inbox` (ISC). */
export const InboxLinedIcon = /*#__PURE__*/ createLineIcon(
  Inbox,
  "InboxLinedIcon"
);

/** Source-derived from Lucide `quote` (ISC). */
export const QuoteIcon = /*#__PURE__*/ createLineIcon(Quote, "QuoteIcon");

/** Source-derived from Lucide `grip-vertical` (ISC). */
export const GripVerticalIcon = /*#__PURE__*/ createLineIcon(
  GripVertical,
  "GripVerticalIcon"
);

export const ViewGridLinedIcon = /*#__PURE__*/ createLineIcon(
  LayoutGrid,
  "ViewGridLinedIcon"
);

export const ViewListLinedIcon = /*#__PURE__*/ createLineIcon(List, "ViewListLinedIcon");

export const LayersLinedIcon = /*#__PURE__*/ createLineIcon(Layers, "LayersLinedIcon");
export const Layers2LinedIcon = /*#__PURE__*/ createLineIcon(Layers2, "Layers2LinedIcon");

/** A custom Workflow: steps joined by a line. Skills keep `SparklesLinedIcon`. */
export const WorkflowLinedIcon = /*#__PURE__*/ createLineIcon(Workflow, "WorkflowLinedIcon");

export const ScaleLinedIcon = /*#__PURE__*/ createLineIcon(Scale, "ScaleLinedIcon");

export const RecentLinedIcon = /*#__PURE__*/ createLineIcon(Clock, "RecentLinedIcon");

export const WorktreeLinedIcon = /*#__PURE__*/ createLineIcon(GitBranch, "WorktreeLinedIcon");
export const GitBranchIcon = WorktreeLinedIcon;
export const GitCommitHorizontalIcon = /*#__PURE__*/ createLineIcon(GitCommitHorizontal, "GitCommitHorizontalIcon");
export const GitPullRequestIcon = /*#__PURE__*/ createLineIcon(GitPullRequest, "GitPullRequestIcon");
export const GitMergeIcon = /*#__PURE__*/ createLineIcon(GitMerge, "GitMergeIcon");
export const GitPullRequestDraftIcon = /*#__PURE__*/ createLineIcon(GitPullRequestDraft, "GitPullRequestDraftIcon");
export const GitPullRequestClosedIcon = /*#__PURE__*/ createLineIcon(GitPullRequestClosed, "GitPullRequestClosedIcon");

export const CodeXmlIcon = /*#__PURE__*/ createLineIcon(CodeXml, "CodeXmlIcon");

export const LocalComputerLinedIcon = /*#__PURE__*/ createLineIcon(
  Monitor,
  "LocalComputerLinedIcon"
);

export const LaptopLinedIcon = /*#__PURE__*/ createLineIcon(Laptop, "LaptopLinedIcon");

export const CloudLinedIcon = /*#__PURE__*/ createLineIcon(Cloud, "CloudLinedIcon");

export const FolderIcon = /*#__PURE__*/ createLineIcon(Folder, "FolderIcon");

const FolderContentsGlyph = createLucideIcon("folder-contents", [
  [
    "path",
    {
      d: "M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z",
      key: "folder"
    }
  ],
  ["path", { d: "M8 12h8M8 16h6", key: "contents" }]
]);

export const FolderContentsLinedIcon = /*#__PURE__*/ createLineIcon(
  FolderContentsGlyph,
  "FolderContentsLinedIcon"
);

const browserBar = "M3 8.7H21M6 6.5h.01M8.6 6.5h.01";

const BrowserGlyph = createLucideIcon("browser", [
  ["rect", { x: "3", y: "4.25", width: "18", height: "15.5", rx: "2.6", key: "window" }],
  ["path", { d: browserBar, key: "bar" }]
]);

export const BrowserLinedIcon = /*#__PURE__*/ createLineIcon(BrowserGlyph, "BrowserLinedIcon");

// The same window in the same place, with its corner left open for the pointer.
const BrowserPointerGlyph = createLucideIcon("browser-pointer", [
  [
    "path",
    {
      d: "M12.4 19.75H5.6A2.6 2.6 0 0 1 3 17.15V6.85A2.6 2.6 0 0 1 5.6 4.25H18.4A2.6 2.6 0 0 1 21 6.85V13.3",
      key: "window"
    }
  ],
  ["path", { d: browserBar, key: "bar" }],
  [
    "path",
    {
      d: "M13.05 13.34Q12.8 12.45 13.68 12.72L22.08 15.82Q22.94 16.15 22.15 16.61L18.95 17.88L21.63 20.65Q22.12 21.13 21.65 21.59L20.92 22.28Q20.5 22.69 20.04 22.21L17.38 19.44L16.02 22.49Q15.6 23.22 15.28 22.4Z",
      fill: "currentColor",
      stroke: "none",
      key: "pointer"
    }
  ]
]);

export const BrowserPointerLinedIcon = /*#__PURE__*/ createLineIcon(
  BrowserPointerGlyph,
  "BrowserPointerLinedIcon"
);

// Three nodes on one ring, each arc leaving a node and stopping short of the
// next: collaborators and Agents meeting inside one project.
const ProjectGlyph = createLucideIcon("project", [
  ["circle", { cx: "4.5", cy: "12", r: "2.25", key: "node-left" }],
  ["circle", { cx: "16.5", cy: "5.07", r: "2.25", key: "node-top" }],
  ["circle", { cx: "16.5", cy: "18.93", r: "2.25", key: "node-bottom" }],
  ["path", { d: "M4.82 9.77A8 8 0 0 1 10.56 4.24", key: "arc-left" }],
  ["path", { d: "M18.27 6.46A8 8 0 0 1 20.19 14.21", key: "arc-top" }],
  ["path", { d: "M14.41 19.77A8 8 0 0 1 6.75 17.56", key: "arc-bottom" }]
]);

export const ProjectLinedIcon = /*#__PURE__*/ createLineIcon(
  ProjectGlyph,
  "ProjectLinedIcon"
);

export function FolderFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M2.5 7A2.5 2.5 0 0 1 5 4.5h4.3c.66 0 1.3.26 1.77.73L12.34 6.5H19A2.5 2.5 0 0 1 21.5 9v8.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5V7Z" />
    </FilledPathIcon>
  );
}

export const FolderOpenLinedIcon = /*#__PURE__*/ createLineIcon(
  FolderOpen,
  "FolderOpenLinedIcon"
);

export const FolderInputLinedIcon = /*#__PURE__*/ createLineIcon(
  FolderInput,
  "FolderInputLinedIcon"
);

export const DashboardIcon = /*#__PURE__*/ createLineIcon(House, "DashboardIcon");

export const HealthIcon = /*#__PURE__*/ createLineIcon(HardDrive, "HealthIcon");

export function ActivitySpinnerIcon({ strokeWidth = 2, ...props }: IconProps) {
  return (
    <SvgIcon {...props}>
      {[0, 60, 120, 180, 240, 300].map((angle, index) => (
        <path
          key={angle}
          d="M12 3v4"
          opacity={0.35 + index * 0.13}
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth={strokeWidth}
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
    </SvgIcon>
  );
}

export interface LoadingIconProps extends IconProps {
  progress?: number | null;
  trackColor?: string;
}

const loadingIconCircumference = 2 * Math.PI * 9;

export function LoadingIcon({
  progress,
  size = 18,
  title,
  strokeWidth = 2,
  trackColor,
  ...props
}: LoadingIconProps) {
  const normalizedProgress =
    progress === null || progress === undefined
      ? null
      : Math.min(1, Math.max(0, progress));
  return (
    <SvgIcon size={size} title={title} {...props}>
      <circle
        cx="12"
        cy="12"
        opacity={trackColor ? undefined : 0.22}
        r="9"
        stroke={trackColor ?? "currentColor"}
        strokeWidth={strokeWidth}
      />
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeDasharray={
          normalizedProgress === null
            ? "38 57"
            : `${normalizedProgress * loadingIconCircumference} ${loadingIconCircumference}`
        }
        strokeLinecap="round"
        strokeWidth={strokeWidth}
        transform="rotate(-90 12 12)"
      />
    </SvgIcon>
  );
}

export const SettingsIcon = /*#__PURE__*/ createLineIcon(Settings, "SettingsIcon");

export const UserLinedIcon = /*#__PURE__*/ createLineIcon(CircleUser, "UserLinedIcon");

export const UserRoundLinedIcon = /*#__PURE__*/ createLineIcon(
  UserRound,
  "UserRoundLinedIcon"
);

/** Figma `group-lined` glyph for compact member counts. */
export const GroupLinedIcon = /*#__PURE__*/ createLineIcon(Users, "GroupLinedIcon");

const AccountListGlyph = /*#__PURE__*/ createLucideIcon("account-list", [
  ["circle", { cx: "7.25", cy: "7.7", r: "3.4", key: "head" }],
  [
    "path",
    {
      d: "M2 19.5V18a4 4 0 0 1 4-4h2.5a4 4 0 0 1 4 4v1.5M15 6h7m-7 6h7m-5.5 6H22",
      key: "profile-list"
    }
  ]
]);

export const AccountListLinedIcon = /*#__PURE__*/ createLineIcon(
  AccountListGlyph,
  "AccountListLinedIcon"
);

export const TodoLinedIcon = /*#__PURE__*/ createLineIcon(CircleDashed, "TodoLinedIcon");

export const CloseIcon = /*#__PURE__*/ createLineIcon(X, "CloseIcon");

export const MaximizeIcon = /*#__PURE__*/ createLineIcon(Maximize2, "MaximizeIcon");

export const RestoreIcon = /*#__PURE__*/ createLineIcon(Minimize2, "RestoreIcon");

export const GridLeftLinedIcon = /*#__PURE__*/ createLineIcon(PanelLeft, "GridLeftLinedIcon");

export const AppWindowIcon = /*#__PURE__*/ createLineIcon(LayoutPanelLeft, "AppWindowIcon");

export function LockFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M7 9.5V7a5 5 0 0 1 10 0v2.5h.5A2.5 2.5 0 0 1 20 12v7.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5V12a2.5 2.5 0 0 1 2.5-2.5H7Zm2 0h6V7a3 3 0 0 0-6 0v2.5Z"
      />
    </FilledPathIcon>
  );
}

export const ShieldLinedIcon = /*#__PURE__*/ createLineIcon(Shield, "ShieldLinedIcon");

export const ArrowLeftIcon = /*#__PURE__*/ createLineIcon(ChevronLeft, "ArrowLeftIcon");

export const ArrowRightIcon = /*#__PURE__*/ createLineIcon(ChevronRight, "ArrowRightIcon");

export const ArrowForwardIcon = /*#__PURE__*/ createLineIcon(ArrowRight, "ArrowForwardIcon");
export const ForwardLinedIcon = /*#__PURE__*/ createLineIcon(Forward, "ForwardLinedIcon");

/** Something can change places with another of its kind. */
export const SwapIcon = /*#__PURE__*/ createLineIcon(ArrowLeftRight, "SwapIcon");

export const ArrowDownIcon = /*#__PURE__*/ createLineIcon(ArrowDown, "ArrowDownIcon");

export const ArrowUpIcon = /*#__PURE__*/ createLineIcon(ArrowUp, "ArrowUpIcon");

export const ArrowUpRightIcon = /*#__PURE__*/ createLineIcon(
  ArrowUpRight,
  "ArrowUpRightIcon"
);

export const CheckIcon = /*#__PURE__*/ createLineIcon(Check, "CheckIcon");

/** Bold-weight check glyph for compact checkbox indicators. */
export const CheckBoldIcon = /*#__PURE__*/ createLineIcon(Check, "CheckBoldIcon");

/** Figma checkbox glyph for a selected menu item. */
export const CheckLinedIcon = /*#__PURE__*/ createLineIcon(Check, "CheckLinedIcon", 10.67);
export const CheckAllLinedIcon = /*#__PURE__*/ createLineIcon(CheckCheck, "CheckAllLinedIcon");

/** Figma checkbox glyph for a partially selected menu item. */
export function MinimaxLinedIcon(props: IconProps) {
  return (
    <SvgIcon
      fill="currentColor"
      size={props.size ?? 10.67}
      viewBox="0 0 10.6667 10.6667"
      {...props}
    >
      <path
        d="M211.111 284.556C211.357 284.556 211.556 284.755 211.556 285C211.556 285.246 211.357 285.445 211.111 285.445H204.889C204.644 285.445 204.445 285.246 204.445 285C204.445 284.755 204.644 284.556 204.889 284.556H211.111Z"
        fill="currentColor"
        transform="translate(-202.6667 -279.6667)"
      />
    </SvgIcon>
  );
}

export const AtLinedIcon = /*#__PURE__*/ createLineIcon(AtSign, "AtLinedIcon");

export const DollarLinedIcon = /*#__PURE__*/ createLineIcon(DollarSign, "DollarLinedIcon");

export const SlashSquareLinedIcon = /*#__PURE__*/ createLineIcon(
  SquareSlash,
  "SlashSquareLinedIcon"
);

export const CreateFolderLinedIcon = /*#__PURE__*/ createLineIcon(
  FolderPlus,
  "CreateFolderLinedIcon"
);

export const ChevronDownIcon = /*#__PURE__*/ createLineIcon(ChevronDown, "ChevronDownIcon");

export const ChevronUpIcon = /*#__PURE__*/ createLineIcon(ChevronUp, "ChevronUpIcon");

export const MinusIcon = /*#__PURE__*/ createLineIcon(Minus, "MinusIcon");

export const AddIcon = /*#__PURE__*/ createLineIcon(Plus, "AddIcon");

export const AddLinedIcon = /*#__PURE__*/ createLineIcon(Plus, "AddLinedIcon");

/** System zoom-in glyph for document and media viewers. */
export const ZoomInIcon = /*#__PURE__*/ createLineIcon(ZoomIn, "ZoomInIcon");

/** System zoom-out glyph for document and media viewers. */
export const ZoomOutIcon = /*#__PURE__*/ createLineIcon(ZoomOut, "ZoomOutIcon");

export const CopyIcon = /*#__PURE__*/ createLineIcon(Copy, "CopyIcon");

export const StarIcon = /*#__PURE__*/ createLineIcon(Star, "StarIcon");

export const EyeIcon = /*#__PURE__*/ createLineIcon(Eye, "EyeIcon");

export const FileIcon = /*#__PURE__*/ createLineIcon(File, "FileIcon");

export const PaperclipIcon = /*#__PURE__*/ createLineIcon(Paperclip, "PaperclipIcon");

export const FileLinedIcon = /*#__PURE__*/ createLineIcon(FilePlus, "FileLinedIcon");

export const FileTextIcon = /*#__PURE__*/ createLineIcon(FileText, "FileTextIcon");

export const FileCodeIcon = /*#__PURE__*/ createLineIcon(FileCode, "FileCodeIcon");

export const FileArchiveIcon = /*#__PURE__*/ createLineIcon(FileArchive, "FileArchiveIcon");

/** A slide deck (ppt / pptx) — a file with a rising chart. */
export const PptFileIcon = /*#__PURE__*/ createLineIcon(
  FileChartColumnIncreasing,
  "PptFileIcon"
);

/** A spreadsheet or table of data (xls / xlsx / csv / tsv). */
export const SpreadsheetFileIcon = /*#__PURE__*/ createLineIcon(
  ChartNoAxesCombined,
  "SpreadsheetFileIcon"
);

/** An audio recording (mp3 / wav / m4a …). */
export const AudioFileIcon = /*#__PURE__*/ createLineIcon(FileMusic, "AudioFileIcon");

export const TerminalLinedIcon = /*#__PURE__*/ createLineIcon(
  SquareTerminal,
  "TerminalLinedIcon"
);

export const ImageFileIcon = /*#__PURE__*/ createLineIcon(FileImage, "ImageFileIcon");

export const CameraIcon = /*#__PURE__*/ createLineIcon(Camera, "CameraIcon");

export const EditIcon = /*#__PURE__*/ createLineIcon(SquarePen, "EditIcon");

export const LocateLinedIcon = /*#__PURE__*/ createLineIcon(LogIn, "LocateLinedIcon");

/** Minimal crosshair glyph for locating a task in the main conversation. */
const LocateCrosshairGlyph = createLucideIcon("locate-crosshair", [
  ["circle", { cx: "12", cy: "12", r: "7", key: "ring" }],
  ["path", { d: "M12 2v3", key: "tick-top" }],
  ["path", { d: "M12 19v3", key: "tick-bottom" }],
  ["path", { d: "M2 12h3", key: "tick-left" }],
  ["path", { d: "M19 12h3", key: "tick-right" }],
  [
    "circle",
    { cx: "12", cy: "12", r: "1.85", fill: "currentColor", stroke: "none", key: "center" }
  ]
]);

export const LocateCrosshairLinedIcon = /*#__PURE__*/ createLineIcon(
  LocateCrosshairGlyph,
  "LocateCrosshairLinedIcon"
);

export const MoreHorizontalIcon = /*#__PURE__*/ createLineIcon(
  Ellipsis,
  "MoreHorizontalIcon"
);

/** Delicate linear Pin glyph calibrated to match the trailing Pin indicator across the workbench. */
export function PinIcon({
  className,
  size = 18,
  strokeWidth,
  title,
  ...props
}: IconProps) {
  const numericSize =
    typeof size === "number" ? size : Number.parseFloat(size ?? "");
  const useScalingStroke = strokeWidth === undefined;
  const resolvedStrokeWidth =
    strokeWidth ??
    (Number.isFinite(numericSize) && numericSize > 20
      ? Math.round(((1.35 * 24) / numericSize) * 100) / 100
      : 1.85);
  return (
    <Pin
      {...props}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      role={title ? "img" : undefined}
      data-scaling-stroke={useScalingStroke ? "true" : undefined}
      className={
        className ? `dokod-line-icon ${className}` : "dokod-line-icon"
      }
      fill="none"
      size={size}
      strokeWidth={resolvedStrokeWidth}
    />
  );
}


export const RefreshIcon = /*#__PURE__*/ createLineIcon(RefreshCw, "RefreshIcon");

/** Source-derived from the Figma retry-lined transfer action icon. */
export const RetryLinedIcon = /*#__PURE__*/ createLineIcon(RotateCw, "RetryLinedIcon");

/** App restart: a power symbol whose ring ends in an arrowhead, distinct from refresh and retry. */
export function RestartLinedIcon({ size = 18, strokeWidth = 2, title, ...props }: IconProps) {
  return (
    <SvgIcon size={size} title={title} {...props}>
      <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={strokeWidth}>
        <path d="M12 2v10" />
        <path d="M18.4 6.6a9 9 0 1 1-12.77.04" />
        <path d="M1.2 6.2h5v5" />
      </g>
    </SvgIcon>
  );
}

export const SearchIcon = /*#__PURE__*/ createLineIcon(Search, "SearchIcon");

/** Source-derived from Lucide `funnel` for compact filter controls. */
export const SlidersLinedIcon = /*#__PURE__*/ createLineIcon(
  SlidersHorizontal,
  "SlidersLinedIcon"
);

export const FiltersLinedIcon = /*#__PURE__*/ createLineIcon(Funnel, "FiltersLinedIcon");

export const DownloadIcon = /*#__PURE__*/ createLineIcon(Download, "DownloadIcon");

export const DeleteIcon = /*#__PURE__*/ createLineIcon(Trash2, "DeleteIcon");

export const UploadIcon = /*#__PURE__*/ createLineIcon(Upload, "UploadIcon");

export const VideoFileIcon = /*#__PURE__*/ createLineIcon(FileVideo, "VideoFileIcon");

export const FolderFailedIcon = /*#__PURE__*/ createLineIcon(FolderX, "FolderFailedIcon");

export const ImageGenerateIcon = /*#__PURE__*/ createLineIcon(ImagePlus, "ImageGenerateIcon");

export const IssueIcon = /*#__PURE__*/ createLineIcon(ClipboardList, "IssueIcon");

export const KeyboardIcon = /*#__PURE__*/ createLineIcon(Keyboard, "KeyboardIcon");

export const LinkIcon = /*#__PURE__*/ createLineIcon(Link2, "LinkIcon");

export const ConnectorLinedIcon = /*#__PURE__*/ createLineIcon(Plug, "ConnectorLinedIcon");

export const NavAgentsIcon = /*#__PURE__*/ createLineIcon(Bot, "NavAgentsIcon");

export const PanelIcon = /*#__PURE__*/ createLineIcon(PanelRight, "PanelIcon");
export const CollapseLinedIcon = /*#__PURE__*/ createLineIcon(PanelRight, "CollapseLinedIcon");
/** Two separate side-by-side windows — dock a drawer as a split pane; unframed to stay distinct from CollapseLinedIcon. */
const SplitDockGlyph = createLucideIcon("split-dock", [
  ["rect", { x: "1.5", y: "6", width: "8.75", height: "12", rx: "2", key: "left" }],
  ["rect", { x: "13.75", y: "6", width: "8.75", height: "12", rx: "2", key: "right" }]
]);
export const SplitDockLinedIcon = /*#__PURE__*/ createLineIcon(SplitDockGlyph, "SplitDockLinedIcon");
export const ChevronsUpDownIcon = /*#__PURE__*/ createLineIcon(ChevronsUpDown, "ChevronsUpDownIcon");
export const ChevronsDownUpIcon = /*#__PURE__*/ createLineIcon(ChevronsDownUp, "ChevronsDownUpIcon");

export const ProductIcon = /*#__PURE__*/ createLineIcon(FileText, "ProductIcon");

export const ProductDocIcon = /*#__PURE__*/ createLineIcon(FileText, "ProductDocIcon");

export const WebIcon = /*#__PURE__*/ createLineIcon(Globe, "WebIcon");

export const IncognitoLinedIcon = /*#__PURE__*/ createLineIcon(HatGlasses, "IncognitoLinedIcon");

export const TaskIcon = /*#__PURE__*/ createLineIcon(ListTodo, "TaskIcon");

export const ThinkingIcon = /*#__PURE__*/ createLineIcon(Brain, "ThinkingIcon");

export const InspectIcon = /*#__PURE__*/ createLineIcon(SquareMousePointer, "InspectIcon");

export const ChatIcon = /*#__PURE__*/ createLineIcon(Bot, "ChatIcon");

export const ToolsIcon = /*#__PURE__*/ createLineIcon(Hammer, "ToolsIcon");

export const UploadFolderIcon = /*#__PURE__*/ createLineIcon(FolderUp, "UploadFolderIcon");

export function FailedFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M12 1C18.0751 1 23 5.92487 23 12C23 18.0751 18.0751 23 12 23C5.92487 23 1 18.0751 1 12C1 5.92487 5.92487 1 12 1ZM15.707 8.29297C15.3165 7.90246 14.6835 7.90245 14.293 8.29297L12 10.5859L9.70703 8.29297C9.31651 7.90246 8.68349 7.90245 8.29297 8.29297C7.90248 8.68349 7.90247 9.31652 8.29297 9.70703L10.5859 12L8.29297 14.293C7.90248 14.6835 7.90247 15.3165 8.29297 15.707C8.68349 16.0975 9.31653 16.0975 9.70703 15.707L12 13.4141L14.293 15.707C14.6835 16.0975 15.3165 16.0975 15.707 15.707C16.0975 15.3165 16.0975 14.6835 15.707 14.293L13.4141 12L15.707 9.70703C16.0975 9.31653 16.0975 8.6835 15.707 8.29297Z" />
    </FilledPathIcon>
  );
}

export const FailedLinedIcon = /*#__PURE__*/ createLineIcon(CircleX, "FailedLinedIcon");

export function SuccessFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M12 1C18.0751 1 23 5.92487 23 12C23 18.0751 18.0751 23 12 23C5.92487 23 1 18.0751 1 12C1 5.92487 5.92487 1 12 1ZM16.7295 8.81641C16.3518 8.41355 15.7193 8.39294 15.3164 8.77051L10.666 13.1289L8.68359 11.2705C8.28067 10.8929 7.64819 10.9135 7.27051 11.3164C6.89294 11.7193 6.91355 12.3518 7.31641 12.7295L9.98242 15.2295C10.3671 15.5901 10.9659 15.5901 11.3506 15.2295L16.6836 10.2295C17.0865 9.85181 17.1071 9.21933 16.7295 8.81641Z" />
    </FilledPathIcon>
  );
}

export const SuccessLinedIcon = /*#__PURE__*/ createLineIcon(CircleCheck, "SuccessLinedIcon");

export function WarningFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
    </FilledPathIcon>
  );
}

export const WarningLinedIcon = /*#__PURE__*/ createLineIcon(CircleAlert, "WarningLinedIcon");

export const AskLinedIcon = /*#__PURE__*/ createLineIcon(CircleHelp, "AskLinedIcon");
export const InfoLinedIcon = /*#__PURE__*/ createLineIcon(Info, "InfoLinedIcon");

export function LarkBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="62.16 94.5 407.87 324.19" {...props}>
      <path
        d="M274.18 264.785q.515-.517 1.03-1.027c.685-.688 1.372-1.258 2.056-1.945l1.37-1.372 4.118-4.113 5.598-5.601 4.8-4.797 4.575-4.457 4.796-4.688 4.344-4.344 6.059-6.054c1.14-1.145 2.285-2.29 3.543-3.317 2.168-2.054 4.457-4 6.855-5.828 2.172-1.715 4.344-3.312 6.516-4.914 3.082-2.172 6.398-4.344 9.71-6.285 3.204-1.941 6.63-3.656 10.06-5.371 3.199-1.602 6.515-2.973 9.827-4.23 1.829-.684 3.774-1.372 5.602-2.055.914-.344 1.941-.688 2.856-.914-8.57-33.715-24.227-64.575-45.258-90.86-4.114-5.14-10.399-8.113-17.028-8.113H130.754c-3.203 0-4.457 4-1.945 5.941 59.543 43.66 109.144 99.887 145.03 164.801 0-.226.227-.34.34-.457m0 0"
        fill="#00d6b9"
      />
      <path
        d="M204.79 418.691c90.288 0 169.03-49.828 210.058-123.543 1.488-2.628 2.859-5.257 4.23-7.882q-3.087 6-6.86 11.312l-2.741 3.77c-1.141 1.488-2.399 2.972-3.657 4.457-1.03 1.144-2.058 2.285-3.086 3.316-2.058 2.172-4.343 4.227-6.629 6.172a53 53 0 0 1-3.886 3.2c-1.598 1.144-3.086 2.284-4.684 3.429-1.031.683-2.058 1.371-3.086 1.941-1.144.684-2.172 1.258-3.316 1.942a131 131 0 0 1-6.969 3.543c-2.059.918-4.117 1.828-6.289 2.515-2.285.801-4.57 1.602-6.969 2.285-3.543.914-7.086 1.715-10.742 2.286-2.629.457-5.258.687-8 .914-2.86.23-5.601.23-8.457.23-3.086 0-6.289-.23-9.488-.57a83 83 0 0 1-7.086-1.031c-2.055-.34-4.113-.801-6.168-1.258-1.031-.227-2.176-.57-3.203-.797-2.973-.8-6.055-1.602-9.028-2.516-1.488-.457-2.972-.914-4.457-1.258-2.172-.683-4.457-1.37-6.629-2.058-1.828-.57-3.656-1.14-5.37-1.711q-2.573-.86-5.145-1.715c-1.14-.344-2.285-.8-3.543-1.144-1.371-.457-2.856-1.028-4.227-1.485-1.027-.344-2.058-.687-2.972-1.027-1.942-.688-4-1.488-5.942-2.172-1.144-.457-2.285-.914-3.43-1.258-1.484-.57-3.085-1.144-4.57-1.828-1.601-.687-3.203-1.258-4.8-1.945-1.028-.457-2.06-.797-3.087-1.258-1.257-.57-2.628-1.027-3.886-1.598-1.028-.457-1.942-.8-2.969-1.258l-3.086-1.37c-.914-.344-1.832-.801-2.746-1.145a44 44 0 0 1-2.512-1.14c-.8-.345-1.715-.802-2.515-1.145-.914-.344-1.715-.801-2.512-1.141-1.031-.457-2.172-1.031-3.203-1.484-1.14-.575-2.285-1.032-3.426-1.602-1.258-.574-2.402-1.144-3.66-1.715-1.027-.457-2.055-1.027-3.082-1.484-54.172-26.973-102.172-63.086-143.09-106.746-2.055-2.172-5.71-.684-5.71 2.289l.112 154.398v12.57c0 7.317 3.543 14.06 9.598 18.172 38.172 24.801 83.773 39.543 132.914 39.543m0 0"
        fill="#3370ff"
      />
      <path
        d="M414.84 295.188c0 .113-.113.113-.113.226zl.8-1.489c-.343.457-.574 1.028-.8 1.488m3.793-7.05.226-.457.114-.23q-.17.513-.34.687m0 0"
        fill="#133c9a"
      />
      <path
        d="M470.035 201.121c-18.285-9.031-38.86-14.059-60.687-14.059-12.914 0-25.485 1.829-37.371 5.141-1.372.344-2.743.8-4.114 1.258-.914.344-1.941.574-2.855.914-1.945.688-3.774 1.375-5.602 2.059-3.316 1.257-6.629 2.742-9.828 4.23-3.43 1.598-6.742 3.426-10.058 5.371a128 128 0 0 0-9.715 6.285c-2.285 1.602-4.457 3.2-6.512 4.914a154 154 0 0 0-6.86 5.828c-1.14 1.141-2.398 2.172-3.542 3.313l-6.055 6.059-4.344 4.343-4.8 4.684-4.57 4.46-4.802 4.798-11.086 11.086c-.687.687-1.37 1.37-2.058 1.945l-1.028 1.027c-.457.457-1.027 1.028-1.601 1.485-.57.57-1.14 1.031-1.711 1.601a244.4 244.4 0 0 1-49.828 35.313c1.027.457 2.168 1.027 3.199 1.488.8.34 1.715.797 2.512 1.14.8.344 1.715.801 2.515 1.145.801.344 1.602.684 2.516 1.14.914.345 1.828.802 2.742 1.145l3.086 1.371c1.027.457 1.942.801 2.969 1.258 1.258.57 2.629 1.028 3.887 1.598 1.03.46 2.058.8 3.086 1.258 1.601.687 3.199 1.258 4.8 1.945 1.485.57 3.086 1.14 4.57 1.828 1.145.457 2.286.914 3.43 1.258 1.946.684 4 1.484 5.946 2.172a81 81 0 0 1 2.968 1.027c1.371.457 2.856 1.028 4.23 1.485 1.141.343 2.286.8 3.544 1.14q2.567.86 5.14 1.719c1.829.57 3.657 1.14 5.372 1.71 2.171.688 4.457 1.376 6.628 2.06 1.489.457 2.973.914 4.457 1.257 2.973.914 5.942 1.715 9.032 2.512 1.027.344 2.168.574 3.199.8 2.055.458 4.113.915 6.172 1.259 2.398.457 4.683.8 7.082 1.03 3.203.34 6.402.571 9.488.571 2.856 0 5.715 0 8.457-.23 2.63-.227 5.371-.457 8-.914 3.656-.57 7.2-1.371 10.742-2.286 2.399-.683 4.688-1.37 6.973-2.285 2.172-.8 4.227-1.601 6.285-2.515 2.399-1.028 4.684-2.285 6.973-3.543 1.14-.57 2.168-1.258 3.312-1.942 1.028-.687 2.059-1.257 3.086-1.945 1.602-1.027 3.2-2.168 4.684-3.426a52 52 0 0 0 3.887-3.203c2.289-1.941 4.457-4 6.628-6.168 1.032-1.031 2.06-2.172 3.086-3.316 1.258-1.485 2.516-2.969 3.657-4.457.918-1.258 1.828-2.512 2.742-3.77 2.515-3.543 4.8-7.316 6.86-11.199l2.284-4.688 21.145-42.171v.113c6.742-14.742 16.226-28.113 27.656-39.426m0 0"
        fill="#133c9a"
      />
    </SvgIcon>
  );
}

export function SlackBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 128 128" {...props}>
      <path d="M26.8925 80.886C26.8925 88.2866 20.8469 94.3323 13.4463 94.3323C6.04561 94.3323 0 88.2866 0 80.886C0 73.4853 6.04561 67.4397 13.4463 67.4397H26.8925V80.886Z" fill="#e01e5a" />
      <path d="M33.6675 80.886C33.6675 73.4853 39.7131 67.4397 47.1137 67.4397C54.5144 67.4397 60.56 73.4853 60.56 80.886V114.554C60.56 121.954 54.5144 128 47.1137 128C39.7131 128 33.6675 121.954 33.6675 114.554V80.886Z" fill="#e01e5a" />
      <path d="M47.1137 26.8925C39.7131 26.8925 33.6675 20.8469 33.6675 13.4463C33.6675 6.0456 39.7131 0 47.1137 0C54.5144 0 60.56 6.0456 60.56 13.4463V26.8925H47.1137Z" fill="#36c5f0" />
      <path d="M47.114 33.6678C54.5147 33.6678 60.5603 39.7134 60.5603 47.114C60.5603 54.5147 54.5147 60.5603 47.114 60.5603H13.4463C6.0456 60.5603 0 54.5147 0 47.114C0 39.7134 6.0456 33.6678 13.4463 33.6678H47.114Z" fill="#36c5f0" />
      <path d="M101.107 47.114C101.107 39.7134 107.153 33.6678 114.554 33.6678C121.954 33.6678 128 39.7134 128 47.114C128 54.5147 121.954 60.5603 114.554 60.5603H101.107V47.114Z" fill="#2eb67d" />
      <path d="M94.3322 47.114C94.3322 54.5147 88.2866 60.5603 80.8859 60.5603C73.4853 60.5603 67.4397 54.5147 67.4397 47.114V13.4463C67.4397 6.0456 73.4853 0 80.8859 0C88.2866 0 94.3322 6.0456 94.3322 13.4463V47.114Z" fill="#2eb67d" />
      <path d="M80.8859 101.107C88.2866 101.107 94.3322 107.153 94.3322 114.554C94.3322 121.954 88.2866 128 80.8859 128C73.4853 128 67.4397 121.954 67.4397 114.554V101.107H80.8859Z" fill="#ecb22e" />
      <path d="M80.8859 94.3323C73.4853 94.3323 67.4397 88.2866 67.4397 80.886C67.4397 73.4853 73.4853 67.4397 80.8859 67.4397H114.554C121.954 67.4397 128 73.4853 128 80.886C128 88.2866 121.954 94.3323 114.554 94.3323H80.8859Z" fill="#ecb22e" />
    </SvgIcon>
  );
}

export function TelegramBrandIcon(props: IconProps) {
  const gradientId = React.useId();
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <defs>
        <linearGradient
          id={gradientId}
          x1="12"
          y1="0"
          x2="12"
          y2="24"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#37b6f0" />
          <stop offset="1" stopColor="#1e96d4" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gradientId})`}
        d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
      />
    </SvgIcon>
  );
}

/** Microsoft Teams mark in its brand colors. */
export function MicrosoftTeamsBrandIcon(props: IconProps) {
  const gradientId = React.useId();
  return (
    <SvgIcon fill="#000" viewBox="0 0 256 239" {...props}>
      <defs>
        <linearGradient id={gradientId} x1="17.372%" x2="82.628%" y1="-6.51%" y2="106.51%">
          <stop offset="0%" stopColor="#5a62c3" />
          <stop offset="50%" stopColor="#4d55bd" />
          <stop offset="100%" stopColor="#3940ab" />
        </linearGradient>
      </defs>
      <path fill="#5059c9" d="M178.563 89.302h66.125c6.248 0 11.312 5.065 11.312 11.312v60.231c0 22.96-18.613 41.574-41.573 41.574h-.197c-22.96.003-41.576-18.607-41.579-41.568V95.215a5.91 5.91 0 0 1 5.912-5.913" />
      <circle cx="223.256" cy="50.605" r="26.791" fill="#5059c9" />
      <circle cx="139.907" cy="38.698" r="38.698" fill="#7b83eb" />
      <path fill="#7b83eb" d="M191.506 89.302H82.355c-6.173.153-11.056 5.276-10.913 11.449v68.697c-.862 37.044 28.445 67.785 65.488 68.692c37.043-.907 66.35-31.648 65.489-68.692v-68.697c.143-6.173-4.74-11.296-10.913-11.449" />
      <path d="M142.884 89.302v96.268a10.96 10.96 0 0 1-6.787 10.062c-1.3.55-2.697.833-4.108.833H76.68c-.774-1.965-1.488-3.93-2.084-5.953a72.5 72.5 0 0 1-3.155-21.076v-68.703c-.143-6.163 4.732-11.278 10.895-11.43z" opacity=".1" />
      <path d="M136.93 89.302v102.222c0 1.411-.283 2.808-.833 4.108a10.96 10.96 0 0 1-10.062 6.787H79.48c-1.012-1.965-1.965-3.93-2.798-5.954a59 59 0 0 1-2.084-5.953a72.5 72.5 0 0 1-3.155-21.076v-68.703c-.143-6.163 4.732-11.278 10.895-11.43z" opacity=".2" />
      <path d="M136.93 89.302v90.315c-.045 5.998-4.896 10.85-10.895 10.895H74.597a72.5 72.5 0 0 1-3.155-21.076v-68.703c-.143-6.163 4.732-11.278 10.895-11.43z" opacity=".2" />
      <path d="M130.977 89.302v90.315c-.046 5.998-4.897 10.85-10.895 10.895H74.597a72.5 72.5 0 0 1-3.155-21.076v-68.703c-.143-6.163 4.732-11.278 10.895-11.43z" opacity=".2" />
      <path d="M142.884 58.523v18.753c-1.012.06-1.965.12-2.977.12s-1.965-.06-2.977-.12a32.7 32.7 0 0 1-5.953-.952a38.7 38.7 0 0 1-26.791-22.742a33 33 0 0 1-1.905-5.954h29.708c6.007.023 10.872 4.887 10.895 10.895" opacity=".1" />
      <path d="M136.93 64.476v12.8a32.7 32.7 0 0 1-5.953-.952a38.7 38.7 0 0 1-26.79-22.742h21.848c6.008.022 10.872 4.887 10.895 10.894" opacity=".2" />
      <path d="M136.93 64.476v12.8a32.7 32.7 0 0 1-5.953-.952a38.7 38.7 0 0 1-26.79-22.742h21.848c6.008.022 10.872 4.887 10.895 10.894" opacity=".2" />
      <path d="M130.977 64.476v11.848a38.7 38.7 0 0 1-26.791-22.743h15.896c6.008.023 10.872 4.888 10.895 10.895" opacity=".2" />
      <path fill={`url(#${gradientId})`} d="M10.913 53.581h109.15c6.028 0 10.914 4.886 10.914 10.913v109.151c0 6.027-4.886 10.913-10.913 10.913H10.913C4.886 184.558 0 179.672 0 173.645V64.495C0 58.466 4.886 53.58 10.913 53.58" />
      <path fill="#fff" d="M94.208 95.125h-21.82v59.416H58.487V95.125H36.769V83.599h57.439z" />
    </SvgIcon>
  );
}

/** LINE app icon: the white speech bubble on the brand green tile. */
export function LineBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <rect width="24" height="24" rx="5.4" fill="#06c755" />
      <path
        fill="#fff"
        transform="translate(3.6 3.6) scale(.7)"
        d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314"
      />
    </SvgIcon>
  );
}

export function GitHubBrandIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M12 2C6.47715 2 2 6.58805 2 12.2535C2 16.7879 4.86531 20.6278 8.8393 21.9869C9.3393 22.0813 9.52273 21.7649 9.52273 21.4945C9.52273 21.2535 9.51446 20.6155 9.50826 19.7689C6.72624 20.3891 6.13946 18.3957 6.13946 18.3957C5.68595 17.2133 5.02893 16.8989 5.02893 16.8989C4.1219 16.2631 5.09711 16.2765 5.09711 16.2765C6.10124 16.3499 6.62913 17.3339 6.62913 17.3339C7.52066 18.9013 8.96818 18.4481 9.53926 18.1861C9.62913 17.5227 9.88843 17.0701 10.1736 16.8131C7.95145 16.5535 5.61674 15.6749 5.61674 11.7395C5.61674 10.6195 6.0062 9.7047 6.64566 8.98729C6.54339 8.72849 6.19959 7.68513 6.7438 6.27257C6.7438 6.27257 7.58471 5.99657 9.49587 7.32369C10.2946 7.09649 11.151 6.98289 12 6.97849C12.849 6.98289 13.7054 7.09649 14.5062 7.32369C16.4153 5.99657 17.2541 6.27257 17.2541 6.27257C17.8004 7.68513 17.4566 8.72849 17.3543 8.98729C17.9959 9.7047 18.3812 10.6195 18.3812 11.7395C18.3812 15.6857 16.0424 16.5509 13.814 16.8051C14.1736 17.1217 14.4938 17.7461 14.4938 18.7027C14.4938 20.0739 14.4814 21.1809 14.4814 21.4945C14.4814 21.7671 14.6612 22.0875 15.1719 21.9851C19.1399 20.6215 22 16.7869 22 12.2535C22 6.58805 17.5228 2 12 2Z" />
    </FilledPathIcon>
  );
}

export function XBrandIcon(props: IconProps) {
  return (
    <SvgIcon fill="currentColor" viewBox="-2 -2 20 20" {...props}>
      <path d="M12.6.75h2.454l-5.36 6.142L16 15.25h-4.937l-3.867-5.07-4.425 5.07H.316l5.733-6.57L0 .75h5.063l3.495 4.633L12.601.75Zm-.86 13.028h1.36L4.323 2.145H2.865z" />
    </SvgIcon>
  );
}

const DISCORD_MARK_PATH =
  "M13.545 2.907a13.2 13.2 0 0 0-3.257-1.011.05.05 0 0 0-.052.025c-.141.25-.297.577-.406.833a12.2 12.2 0 0 0-3.658 0 8 8 0 0 0-.412-.833.05.05 0 0 0-.052-.025c-1.125.194-2.22.534-3.257 1.011a.04.04 0 0 0-.021.018C.356 6.024-.213 9.047.066 12.032q.003.022.021.037a13.3 13.3 0 0 0 3.995 2.02.05.05 0 0 0 .056-.019q.463-.63.818-1.329a.05.05 0 0 0-.01-.059l-.018-.011a9 9 0 0 1-1.248-.595.05.05 0 0 1-.02-.066l.015-.019q.127-.095.248-.195a.05.05 0 0 1 .051-.007c2.619 1.196 5.454 1.196 8.041 0a.05.05 0 0 1 .053.007q.121.1.248.195a.05.05 0 0 1-.004.085 8 8 0 0 1-1.249.594.05.05 0 0 0-.03.03.05.05 0 0 0 .003.041c.24.465.515.909.817 1.329a.05.05 0 0 0 .056.019 13.2 13.2 0 0 0 4.001-2.02.05.05 0 0 0 .021-.037c.334-3.451-.559-6.449-2.366-9.106a.03.03 0 0 0-.02-.019m-8.198 7.307c-.789 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.45.73 1.438 1.613 0 .888-.637 1.612-1.438 1.612m5.316 0c-.788 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.451.73 1.438 1.613 0 .888-.631 1.612-1.438 1.612";

/** Monochrome Discord mark that follows the surrounding text color. */
export function DiscordBrandIcon(props: IconProps) {
  return (
    <SvgIcon fill="currentColor" viewBox="-1.5 -1.5 19 19" {...props}>
      <path d={DISCORD_MARK_PATH} />
    </SvgIcon>
  );
}

/** Discord mark in the brand blurple, for channel cards next to the Slack and Telegram marks. */
export function DiscordColorBrandIcon(props: IconProps) {
  return (
    <SvgIcon fill="#5865f2" viewBox="-1.5 -1.5 19 19" {...props}>
      <path d={DISCORD_MARK_PATH} />
    </SvgIcon>
  );
}

export function GoogleBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <path
        fill="#4285f4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34a853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.08.72-2.46 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#fbbc05"
        d="M5.25 14.27a7.2 7.2 0 0 1 0-4.54v-3.1H1.25a12 12 0 0 0 0 10.74l4-3.1Z"
      />
      <path
        fill="#ea4335"
        d="M12 4.76c1.76 0 3.34.6 4.59 1.79l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.25 6.63l4 3.1C6.2 6.88 8.86 4.76 12 4.76Z"
      />
    </SvgIcon>
  );
}

export function AppleBrandIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </FilledPathIcon>
  );
}

export function GmailBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <path d="M2 7.4V18.5C2 19.6 2.9 20.5 4 20.5H6.5V11.8L2 7.4Z" fill="#4285f4" />
      <path d="M17.5 20.5H20C21.1 20.5 22 19.6 22 18.5V7.4L17.5 11.8V20.5Z" fill="#34a853" />
      <path d="M17.5 6.2V11.8L22 7.4V5.9C22 4.3 20.2 3.4 18.9 4.4L17.5 6.2Z" fill="#fbbc04" />
      <path d="M6.5 11.8V6.2L12 10.4L17.5 6.2V11.8L12 16L6.5 11.8Z" fill="#ea4335" />
      <path d="M2 5.9V7.4L6.5 11.8V6.2L5.1 4.4C3.8 3.4 2 4.3 2 5.9Z" fill="#c5221f" />
    </SvgIcon>
  );
}

export function GoogleCalendarBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <rect x="6" y="6" width="12" height="12" fill="#ffffff" />
      <path d="M6 2H18V6H6V2Z" fill="#4285f4" />
      <path d="M18 2H20C21.1 2 22 2.9 22 4V6H18V2Z" fill="#1967d2" />
      <path d="M2 4C2 2.9 2.9 2 4 2H6V18H2V4Z" fill="#4285f4" />
      <path d="M18 6H22V18H18V6Z" fill="#34a853" />
      <path d="M6 18H18V22H6V18Z" fill="#fbbc04" />
      <path d="M2 18H6V22H4C2.9 22 2 21.1 2 20V18Z" fill="#188038" />
      <path d="M18 18H22L18 22V18Z" fill="#ea4335" />
      <path d="M9.1 14.9C8.5 14.9 8 14.6 7.7 14.1L8.5 13.5C8.7 13.8 8.9 14 9.2 14C9.6 14 9.9 13.8 9.9 13.4C9.9 13 9.6 12.8 9.1 12.8H8.6V11.9H9.1C9.5 11.9 9.8 11.7 9.8 11.3C9.8 11 9.5 10.8 9.2 10.8C8.9 10.8 8.7 11 8.5 11.2L7.8 10.6C8.1 10.1 8.6 9.9 9.2 9.9C10.1 9.9 10.8 10.4 10.8 11.2C10.8 11.7 10.5 12.1 10.1 12.3C10.6 12.5 10.9 12.9 10.9 13.5C10.9 14.4 10.1 14.9 9.1 14.9ZM13.5 14.8V11.3L12.6 11.9L12.1 11.1L13.7 10H14.6V14.8H13.5Z" fill="#4285f4" />
    </SvgIcon>
  );
}

export function OutlookBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <rect x="8" y="3" width="13" height="12" rx="1.5" fill="#28a8ea" />
      <path d="M8 9.5L14.5 13.5L21 9.5V19.5C21 20.3 20.3 21 19.5 21H9.5C8.7 21 8 20.3 8 19.5V9.5Z" fill="#0078d4" />
      <path d="M21 9.5L14.5 13.5L8 19.5C8.3 20.4 9 21 9.8 21H19.5C20.3 21 21 20.3 21 19.5V9.5Z" fill="#1490df" />
      <rect x="2" y="7" width="11" height="11" rx="2" fill="#0364b8" />
      <path d="M7.5 9.6C5.9 9.6 4.8 10.8 4.8 12.5C4.8 14.2 5.9 15.4 7.5 15.4C9.1 15.4 10.2 14.2 10.2 12.5C10.2 10.8 9.1 9.6 7.5 9.6ZM7.5 14.1C6.6 14.1 6.1 13.4 6.1 12.5C6.1 11.6 6.6 10.9 7.5 10.9C8.4 10.9 8.9 11.6 8.9 12.5C8.9 13.4 8.4 14.1 7.5 14.1Z" fill="#ffffff" />
    </SvgIcon>
  );
}

export function OutlookCalendarBrandIcon(props: IconProps) {
  return (
    <SvgIcon viewBox="0 0 24 24" {...props}>
      <rect x="3" y="4" width="18" height="17" rx="2.5" fill="#28a8ea" />
      <path d="M3 6.5C3 5.1 4.1 4 5.5 4H18.5C19.9 4 21 5.1 21 6.5V9H3V6.5Z" fill="#0364b8" />
      <rect x="7" y="2" width="2" height="4" rx="1" fill="#0078d4" />
      <rect x="15" y="2" width="2" height="4" rx="1" fill="#0078d4" />
      <rect x="6" y="11.5" width="3" height="3" rx="0.6" fill="#ffffff" />
      <rect x="10.5" y="11.5" width="3" height="3" rx="0.6" fill="#ffffff" />
      <rect x="15" y="11.5" width="3" height="3" rx="0.6" fill="#ffffff" />
      <rect x="6" y="16" width="3" height="3" rx="0.6" fill="#ffffff" />
      <rect x="10.5" y="16" width="3" height="3" rx="0.6" fill="#ffffff" />
    </SvgIcon>
  );
}

export function KeyboardFilledIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M4.5 5A2.5 2.5 0 0 0 2 7.5v9A2.5 2.5 0 0 0 4.5 19h15a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 19.5 5h-15ZM6 9a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm4 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm4 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm4 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM7 14.5a.75.75 0 0 1 .75-.75h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1-.75-.75Z"
      />
    </FilledPathIcon>
  );
}

export function FolderFailedFilledIcon(props: IconProps) {
  const maskId = React.useId();
  return (
    <SvgIcon fill="none" {...props}>
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <path
            d="M9.6 11.1L14.4 15.9M14.4 11.1L9.6 15.9"
            fill="none"
            stroke="black"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </mask>
      </defs>
      <path
        d="M2.5 7A2.5 2.5 0 0 1 5 4.5h4.3c.66 0 1.3.26 1.77.73L12.34 6.5H19A2.5 2.5 0 0 1 21.5 9v8.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5V7Z"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </SvgIcon>
  );
}

export function CreditsIcon(props: IconProps) {
  return (
    <FilledPathIcon {...props}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 1.5C17.799 1.5 22.5 6.201 22.5 12C22.5 17.799 17.799 22.5 12 22.5C6.201 22.5 1.5 17.799 1.5 12C1.5 6.201 6.201 1.5 12 1.5ZM11.602 6.278C11.739 5.908 12.262 5.908 12.399 6.278L13.023 7.964C13.54 9.36 14.641 10.462 16.037 10.978L17.723 11.602C18.092 11.739 18.092 12.262 17.723 12.399L16.037 13.023C14.641 13.54 13.54 14.641 13.023 16.037L12.399 17.723C12.262 18.092 11.739 18.092 11.602 17.723L10.978 16.037C10.462 14.641 9.36 13.54 7.964 13.023L6.278 12.399C5.908 12.262 5.908 11.739 6.278 11.602L7.964 10.978C9.36 10.462 10.462 9.36 10.978 7.964L11.602 6.278Z"
      />
    </FilledPathIcon>
  );
}

export const SignInIcon = /*#__PURE__*/ createLineIcon(LogIn, "SignInIcon");

export const SignOutIcon = /*#__PURE__*/ createLineIcon(LogOut, "SignOutIcon");

export const MessageCenterIcon = /*#__PURE__*/ createLineIcon(
  SquareActivity,
  "MessageCenterIcon"
);
export const UndoIcon = /*#__PURE__*/ createLineIcon(Undo2, "UndoIcon");
export const SunIcon = /*#__PURE__*/ createLineIcon(Sun, "SunIcon");
export const MoonIcon = /*#__PURE__*/ createLineIcon(Moon, "MoonIcon");
export const VolumeOnIcon = /*#__PURE__*/ createLineIcon(Volume2, "VolumeOnIcon");
export const VolumeOffIcon = /*#__PURE__*/ createLineIcon(VolumeX, "VolumeOffIcon");
export const MicIcon = /*#__PURE__*/ createLineIcon(Mic, "MicIcon");
export const MicOffIcon = /*#__PURE__*/ createLineIcon(MicOff, "MicOffIcon");
export const WrapTextIcon = /*#__PURE__*/ createLineIcon(WrapText, "WrapTextIcon");

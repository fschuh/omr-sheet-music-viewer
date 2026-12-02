import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { layoutNoteLabels } from "./noteLabels";
import {
  hitTestNoteheads,
  noteGeometryByPage,
  selectedNoteheadIds,
  type Bounds,
  type NoteheadGeometry,
  type PageNoteGeometry,
} from "./noteGeometry";
import { diagnosticNoteheads } from "./sidecarNoteGeometry";
import {
  MusicXmlNoteMarks,
  MusicXmlPageSurface,
  MusicXmlPageImage,
  usePageImage,
  type HighlightKind,
  type MusicXmlPage,
} from "./musicxml";
import { playbackGroupIdsForPage } from "./playback";
import { valueMismatchGroupIds } from "./noteValues";
import { restGlyph } from "./restGlyphs";
import type { PlaybackCommand, PlaybackMoment, PracticeHand } from "./playback";
import type { PlaybackMode, PlaybackStatus, RealtimePlayhead } from "./realtime";
import type { ListenModeFeedback } from "./noteRecognizer";
import { NOTE_HIGHWAY_TOP_FRACTION } from "./noteHighway/highwayModel";
import { midiToPitchName } from "./piano";
import {
  draggedLoopRegion,
  loopBoundaryPlacement,
  loopMeasureCount,
  loopSegments,
  loopSystems,
  moveLoopHandleTo,
  DEFAULT_LOOP_RESTART,
  effectiveLoopRestart,
  LOOP_COUNT_IN_OFF_HINT,
  LOOP_RESTART_LABELS,
  LOOP_RESTARTS,
  type LoopHandle,
  type LoopRegion,
  type LoopRestart,
  type ScreenLoopSystem,
} from "./loop";
import { LOOP_HANDLE_REACH, LoopPageLayer, LoopPageTint, type LoopHandleEvents } from "./LoopOverlay";
import type {
  DocumentPage,
  ViewportTransform,
  VisualGroup,
  VisualGroupRef,
  VisualPoint,
} from "./types";
import { isLinkedVisualGroup, isSelectableVisualGroup } from "./types";

const MIN_SCALE = 0.08;
const MAX_SCALE = 6;
const CLICK_MOVE_TOLERANCE = 6;
const PAGE_GAP = 28;
const PLAYBACK_EDGE_CLEARANCE = 16;
const MIN_TEMPO_PERCENTAGE = 10;
const MAX_TEMPO_PERCENTAGE = 300;
const MIN_VISIBLE_DOCUMENT_PX = 96;
const DEFAULT_VIEWPORT_TRANSFORM: ViewportTransform = { scale: 1, x: 24, y: 24 };
const NO_REALTIME_GROUPS: readonly string[] = [];
/** The share of the highway, from its far end, over which a system's staves stand in sight, so its labels may clear it. */
const HIGHWAY_CLEARABLE_SHARE = 0.3;
/** The most of the highway, from its far end, that labels may clear. */
const HIGHWAY_MOST_CLEARED = 0.6;
/** Room kept between the lowest label and where the highway comes back, in screen pixels. */
const HIGHWAY_CLEAR_MARGIN = 6;
/** The opacity of the labels of a system under the highway. */
const FAINT_LABEL_OPACITY = 0.2;
/** A footer standing at the top of the score: its height, and a little room. */
const FOOTER_AT_TOP_HEIGHT = 40;
/** In keyboard order, left to right. */
const PRACTICE_HAND_OPTIONS: ReadonlyArray<{
  hand: PracticeHand;
  label: string;
  description: string;
  shortcut?: string;
}> = [
  { hand: "left", label: "LH", description: "Practice the left hand", shortcut: "[" },
  { hand: "both", label: "Both", description: "Play both hands" },
  { hand: "right", label: "RH", description: "Practice the right hand", shortcut: "]" },
];
const NO_GROUP_IDS: ReadonlySet<string> = new Set();

function FitWidthIcon() {
  return (
    <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
      <path d="M7 12h10M7 12l2.5-2.5M7 12l2.5 2.5M17 12l-2.5-2.5M17 12l-2.5 2.5" />
    </svg>
  );
}

function FitPageIcon() {
  return (
    <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="8" y="5" width="8" height="14" rx="1" />
      <path d="M8 3.5H3.5V8M16 3.5h4.5V8M8 20.5H3.5V16M16 20.5h4.5V16" />
    </svg>
  );
}

function LoopIcon() {
  return (
    <svg className="toolbar-icon loop-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M17 4.5 19.5 7 17 9.5" />
      <path d="M4.5 11.5V10a3 3 0 0 1 3-3h12" />
      <path d="M7 19.5 4.5 17 7 14.5" />
      <path d="M19.5 12.5V14a3 3 0 0 1-3 3h-12" />
    </svg>
  );
}

/*
 * Transport icons are drawn rather than typed, so they look the same on every platform:
 * text glyphs like ▶ and Ⅱ take their shape and baseline from whichever font the system
 * falls back to. All but the pause bars have even widths and heights and whole-pixel
 * edges, so they sit exactly in the middle of a 30px button. The square shapes are CSS
 * boxes rather than SVG: WebKitGTK at 2x scaling snaps an SVG's drawing to pixels
 * differently from the button's border, which pushed the stop square a pixel off centre.
 */
function RewindIcon() {
  // Its weight sits on the right (the triangle's base and the bar), so 2px of empty space
  // on the right draws it 1px left of the box centre, where it looks centred.
  return (
    <svg className="transport-icon" width="16" height="12" viewBox="0 0 16 12" aria-hidden="true" focusable="false">
      <path d="M10 0 0 6l10 6z" />
      <rect x="12" y="0" width="2" height="12" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg className="transport-icon" width="10" height="12" viewBox="0 0 10 12" aria-hidden="true" focusable="false">
      <path d="M0 0l10 6-10 6z" />
    </svg>
  );
}

function PauseIcon() {
  return <span className="transport-icon pause-icon" aria-hidden="true" />;
}

function StopIcon() {
  return <span className="transport-icon stop-icon" aria-hidden="true" />;
}

function ResetZoomIcon() {
  return (
    <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4.5 9 7 7v10M16.5 9 19 7v10" />
      <path d="M12 10h.01M12 14h.01" className="toolbar-icon-dots" />
    </svg>
  );
}

export function validTempoPercentage(value: string): number | null {
  if (value.trim() === "") return null;
  const percentage = Number(value);
  return Number.isInteger(percentage) &&
    percentage >= MIN_TEMPO_PERCENTAGE &&
    percentage <= MAX_TEMPO_PERCENTAGE
    ? percentage
    : null;
}

/** How long a tempo shortcut is held at one percentage point a step before it speeds up, in milliseconds. */
const TEMPO_RAMP_START_MS = 1000;
/** How long each further percentage point of a held tempo shortcut's step takes, in milliseconds. */
const TEMPO_RAMP_STEP_MS = 500;
/** The largest step of a held tempo shortcut, in percentage points. */
const TEMPO_RAMP_MAX_STEP = 3;

/**
 * How many percentage points a tempo shortcut held for `heldMs` steps the tempo: one at
 * first, so short holds stay precise, then one more every half second up to three.
 */
export function heldTempoStep(heldMs: number): number {
  if (heldMs < TEMPO_RAMP_START_MS) return 1;
  return Math.min(TEMPO_RAMP_MAX_STEP, 2 + Math.floor((heldMs - TEMPO_RAMP_START_MS) / TEMPO_RAMP_STEP_MS));
}

/** The tempo multiplier `step` percentage points from `multiplier`, kept in range. */
export function steppedTempoMultiplier(multiplier: number, step: number): number {
  const percentage = Math.round(multiplier * 100) + step;
  return Math.min(MAX_TEMPO_PERCENTAGE, Math.max(MIN_TEMPO_PERCENTAGE, percentage)) / 100;
}

export function committedTempoPercentage(value: string): number | null {
  if (value.trim() === "") return null;
  const percentage = Number(value);
  if (!Number.isFinite(percentage)) return null;
  return Math.min(
    MAX_TEMPO_PERCENTAGE,
    Math.max(MIN_TEMPO_PERCENTAGE, Math.round(percentage)),
  );
}

interface DocumentViewerProps {
  documentKey: string;
  pages: DocumentPage[];
  /** Note geometry of every page with music, whatever its source. */
  noteGeometry: readonly PageNoteGeometry[];
  selectedGroup: VisualGroupRef | null;
  highlightAllNotes: boolean;
  showOriginalNoteheadContours: boolean;
  showDetectedNoteheadContours: boolean;
  showRefinedNoteheadContours: boolean;
  showRawStemContours: boolean;
  showDiagnosticVisualGroups?: boolean;
  /** Draw ghosts of the rests that have no rest-shaped ink on the page. */
  showUnsupportedRests?: boolean;
  /** Halo the notes whose printed value disagrees with the recognized one. */
  showValueMismatches?: boolean;
  playbackActive: boolean;
  playbackNoteSoundsEnabled: boolean;
  playbackAvailable: boolean;
  playbackMoment: PlaybackMoment | null;
  playbackMode?: PlaybackMode;
  playbackStatus?: PlaybackStatus;
  realtimeAvailable?: boolean;
  realtimePlayhead?: RealtimePlayhead | null;
  getRealtimePlayhead?: () => RealtimePlayhead | null;
  realtimePlayheadAnimating?: boolean;
  /**
   * Changes whenever the playhead may have moved while not animating, such as after a
   * seek or a rewind while paused; the playhead is drawn again then.
   */
  realtimePlayheadRevision?: unknown;
  realtimeGroupIdsByPage?: Readonly<Record<number, readonly string[]>>;
  tempoBpm?: number;
  tempoMultiplier?: number;
  /** The hand being practised; the hand controls are hidden without onPracticeHandChange. */
  practiceHand?: PracticeHand;
  /** Sound switches for the practised and the other hand, used while one hand is practised. */
  practicedHandSoundEnabled?: boolean;
  otherHandSoundEnabled?: boolean;
  /** The 3D note highway preference, shared by both playback modes. */
  noteHighwayEnabled?: boolean;
  /** The highway is on screen, so playback scrolling keeps the staff above it. */
  noteHighwayVisible?: boolean;
  /**
   * How far down a system reaches with what is drawn under it, such as the fingering editor's
   * labels, in its page's units; null where nothing is.
   */
  systemReachBottom?: (page: MusicXmlPage, systemIndex: number) => number | null;
  /**
   * Told where, in the window's coordinates, the highway should be cleared down to, so that
   * what the systems standing over its far end reach down with stays in sight; null for nowhere.
   */
  onHighwayClearChange?: (clearTo: number | null) => void;
  listenFeedback: ListenModeFeedback;
  /** Realtime waits at each note, while listening, until the player plays it. */
  realtimeWaitEnabled?: boolean;
  /** Realtime is held now, waiting for the player. */
  realtimeWaiting?: boolean;
  /** Loop mode is on; the Loop button is hidden without onLoopToggle. */
  loopMode?: boolean;
  /** The loop drawn on the score, while loop mode is on during playback. */
  loop?: LoopRegion | null;
  /** The repetition being played, from 1. */
  loopPass?: number;
  /** Playback is inside the loop, so the button shows the pass. */
  loopPlaying?: boolean;
  /** Dim the bars outside the loop. */
  loopDimOutside?: boolean;
  /** What realtime does at a loop's end; chosen on the Loop button's menu, shown with onLoopRestartChange. */
  loopRestart?: LoopRestart;
  onLoopRestartChange?: (restart: LoopRestart) => void;
  /** The count-in is on, so a loop can count in to each pass; see effectiveLoopRestart. */
  loopCountInAvailable?: boolean;
  onLoopToggle?: () => void;
  /** A handle was moved to another barline, by dragging or with the arrow keys. */
  onLoopChange?: (region: LoopRegion) => void;
  /** A loop handle was picked up, or dropped. */
  onLoopDragChange?: (dragging: boolean) => void;
  initialViewportTransform?: ViewportTransform;
  onViewportTransformChange?: (transform: ViewportTransform) => void;
  onPlaybackCommand: (command: PlaybackCommand) => void;
  onPlaybackModeChange?: (mode: PlaybackMode) => void;
  onTempoMultiplierChange?: (multiplier: number) => void;
  onNoteHighwayToggle?: () => void;
  onPracticeHandChange?: (hand: PracticeHand) => void;
  onPracticedHandSoundChange?: (enabled: boolean) => void;
  onOtherHandSoundChange?: (enabled: boolean) => void;
  onSelectGroup: (group: VisualGroupRef | null) => void;
  onRetryPage: (pageIndex: number) => void;
  /** More controls at the end of the playback toolbar. */
  toolbarExtra?: ReactNode;
  /** Another mode stands over the score, the fingering editor: the score is framed in its colour. */
  framed?: boolean;
  /**
   * Playback is paused under another mode, the fingering editor, which resumes it: its
   * controls stay as they were, dimmed, and its loop stays drawn, faint, out of reach.
   */
  playbackHeld?: boolean;
  /**
   * Drawn over a page, in the page's box; `scale` is the viewport's zoom and `width` the page's
   * width before it. `reveal` scrolls the score up or down until an element of it is in view,
   * as a popup asks once shown.
   */
  renderPageExtra?: (page: DocumentPage, scale: number, width: number, reveal: RevealElement) => ReactNode;
  /** Below the score. */
  footer?: ReactNode;
  /** Notes of an engraved page to colour while playback is stopped, such as the fingering editor's. */
  noteHighlight?: NoteHighlight | null;
  /** Notes drawn over `noteHighlight` without their stems, such as the one the pointer is over. */
  hoverHighlight?: NoteHighlight | null;
  /** Given, the notehead under a mouse pointer is reported as it moves, and null off any. */
  onHoverGroup?: (group: VisualGroupRef | null) => void;
  /** A moment to keep in view while playback is stopped. */
  followMoment?: PlaybackMoment | null;
  /**
   * Playback's own controls are off, as while the fingering editor is on: only choosing the
   * hand, stepping and hearing the current notes stay available.
   */
  playbackLocked?: boolean;
  /**
   * Engraved pages hold still, as for the fingering editor: each is drawn as one image, with
   * `noteHighlight` drawn over it, so what moves over the pages stays smooth.
   */
  stillPages?: boolean;
}

/** Asks the viewer to scroll up or down until an element over a page is wholly in view. */
export type RevealElement = (element: Element) => void;

export interface NoteHighlight {
  pageIndex: number;
  /** Note keys, which are the noteheads' IDs on an engraved page. */
  keys: readonly string[];
  kind: HighlightKind;
}

const NO_NOTE_KEYS: readonly string[] = [];
const NO_HIGHLIGHT: ReadonlySet<string> = new Set();

interface PointerState {
  pointerId: number;
  x: number;
  y: number;
}

function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

function clampViewportOffset(offset: number, viewportSize: number, contentSize: number): number {
  if (viewportSize <= 0 || contentSize <= 0) return offset;
  const visibleSize = Math.min(MIN_VISIBLE_DOCUMENT_PX, viewportSize, contentSize);
  return Math.min(viewportSize - visibleSize, Math.max(visibleSize - contentSize, offset));
}

export function constrainViewportTransform(
  transform: ViewportTransform,
  viewportWidth: number,
  viewportHeight: number,
  documentWidth: number,
  documentHeight: number,
): ViewportTransform {
  return {
    ...transform,
    x: clampViewportOffset(transform.x, viewportWidth, documentWidth * transform.scale),
    y: clampViewportOffset(transform.y, viewportHeight, documentHeight * transform.scale),
  };
}

function pointerDistance(first: PointerState, second: PointerState): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function midpoint(first: PointerState, second: PointerState): VisualPoint {
  return [(first.x + second.x) / 2, (first.y + second.y) / 2];
}

function pointsToSvg(points: VisualPoint[]): string {
  return points.map(([x, y]) => `${x},${y}`).join(" ");
}

/** Diagnostic visual groups of a PDF page, while Diagnostics shows them. */
export function pageDiagnosticNoteheads(
  page: DocumentPage,
  showDiagnosticVisualGroups: boolean,
): NoteheadGeometry[] {
  return showDiagnosticVisualGroups && page.visualSidecar
    ? diagnosticNoteheads(page.visualSidecar)
    : [];
}

/**
 * The noteheads a page highlights: during playback, the ones sounding; otherwise the
 * selection, with its chord, or every notehead when all are highlighted.
 */
export function pageHighlightIds(
  geometry: PageNoteGeometry | undefined,
  selected: VisualGroupRef | null,
  pageIndex: number,
  highlightAll: boolean,
  diagnostics: readonly NoteheadGeometry[],
  playbackActive: boolean,
  playbackGroupIds: readonly string[],
): Set<string> {
  if (playbackActive) return new Set(playbackGroupIds);
  return selectedNoteheadIds(geometry, selected, pageIndex, highlightAll, diagnostics);
}

/**
 * The notehead a click at `point` selects. Diagnostic groups shown by Diagnostics are
 * candidates too, and win where they overlap notes, since they are shown to be inspected.
 */
export function noteheadAt(
  geometry: PageNoteGeometry,
  diagnostics: readonly NoteheadGeometry[],
  point: VisualPoint,
): NoteheadGeometry | null {
  return hitTestNoteheads(
    [...geometry.noteheads, ...diagnostics],
    point,
    diagnostics.length ? new Set(diagnostics.map((notehead) => notehead.id)) : undefined,
  );
}

/**
 * Where a measure starts in the stacked pages, in document pixels: its system's top and its
 * first barline. Null when no page's systems hold it.
 */
export function measureAnchor(
  pages: readonly Pick<DocumentPage, "index" | "width" | "height">[],
  geometryByPage: ReadonlyMap<number, PageNoteGeometry>,
  layoutWidth: number,
  measure: number,
): [x: number, y: number] | null {
  let pageTop = 0;
  for (const page of pages) {
    const system = geometryByPage.get(page.index)?.systems.find((candidate) =>
      measure >= candidate.firstMeasure && measure < candidate.firstMeasure + candidate.barlines.length - 1);
    if (system) {
      const pageLeft = (layoutWidth - page.width) / 2;
      return [pageLeft + system.barlines[measure - system.firstMeasure], pageTop + system.top];
    }
    pageTop += page.height + PAGE_GAP;
  }
  return null;
}

export interface PlaybackMomentExtents {
  /** Every notehead of the moment's system, in page pixels. */
  system: Bounds;
  momentLeft: number;
  momentRight: number;
  /** The moment's noteheads together with any pitch labels shown beside them. */
  contentLeft: number;
  contentRight: number;
}

export function playbackMomentExtents(
  geometry: PageNoteGeometry | undefined,
  page: Pick<DocumentPage, "width" | "height">,
  moment: PlaybackMoment,
  withNoteLabels = true,
): PlaybackMomentExtents | null {
  if (!geometry) return null;
  const systemNoteheads = geometry.noteheads.filter(
    (notehead) => notehead.systemIndex === moment.staffGroupIndex,
  );
  const momentIds = new Set(moment.visualGroupIds);
  const momentNoteheads = systemNoteheads.filter((notehead) => momentIds.has(notehead.id));
  if (systemNoteheads.length === 0 || momentNoteheads.length === 0) return null;

  const systemBoxes = systemNoteheads.map((notehead) => notehead.bounds);
  const momentBoxes = momentNoteheads.map((notehead) => notehead.bounds);
  const momentLabels = withNoteLabels
    ? layoutNoteLabels(geometry, momentIds, page.width, page.height)
    : [];
  return {
    system: [
      Math.min(...systemBoxes.map((box) => box[0])),
      Math.min(...systemBoxes.map((box) => box[1])),
      Math.max(...systemBoxes.map((box) => box[2])),
      Math.max(...systemBoxes.map((box) => box[3])),
    ],
    momentLeft: Math.min(...momentBoxes.map((box) => box[0])),
    momentRight: Math.max(...momentBoxes.map((box) => box[2])),
    contentLeft: Math.min(
      ...momentBoxes.map((box) => box[0]),
      ...momentLabels.map((label) => label.x),
    ),
    contentRight: Math.max(
      ...momentBoxes.map((box) => box[2]),
      ...momentLabels.map((label) => label.x + label.width),
    ),
  };
}

export function shouldScrollPlaybackHorizontally(
  momentLeft: number,
  momentRight: number,
  staffLeft: number,
  staffRight: number,
  safeLeft: number,
  safeRight: number,
  viewportWidth: number,
  edgeClearance = PLAYBACK_EDGE_CLEARANCE,
): boolean {
  const needsLeftwardReveal =
    momentLeft < safeLeft && Math.min(momentLeft, staffLeft) < edgeClearance;
  const needsRightwardReveal =
    momentRight > safeRight &&
    Math.max(momentRight, staffRight) > viewportWidth - edgeClearance;
  return needsLeftwardReveal || needsRightwardReveal;
}

/** How close to an edge of the view a dragged loop handle starts scrolling, in screen pixels. */
const LOOP_EDGE_ZONE = 48;
/** The fastest a dragged loop handle scrolls the view, in screen pixels per frame. */
const LOOP_EDGE_MAX_SPEED = 18;
/**
 * How long realtime playback leaves the view where a moved loop end put it before
 * following the playhead again, in milliseconds.
 */
const LOOP_EDIT_FOLLOW_HOLD_MS = 500;
/** How far past the document's edge a loop handle may scroll, and the room kept around one it reveals, in screen pixels. */
const LOOP_SCROLL_PADDING = 32;

/**
 * One frame of scrolling along one axis while a loop handle is dragged at `pointer`: the
 * nearer an edge of the view [start, end] it is, the faster the document moves to show
 * what lies past that edge, as long as the document [contentStart, contentEnd] reaches
 * past it. Positive moves the document down or right, showing what lies above or left.
 * It scrolls only toward the edge the pointer last travelled toward, its `heading`
 * (negative toward start, positive toward end), so dragging away from an edge never
 * scrolls toward it.
 */
export function loopEdgeScrollStep(
  pointer: number,
  start: number,
  end: number,
  contentStart: number,
  contentEnd: number,
  heading: number,
): number {
  const zone = Math.min(LOOP_EDGE_ZONE, (end - start) / 4);
  if (zone <= 0) return 0;
  if (heading < 0 && pointer < start + zone && contentStart < start) {
    const depth = Math.min(1, (start + zone - pointer) / zone);
    return Math.min(start - contentStart, Math.ceil(depth * LOOP_EDGE_MAX_SPEED));
  }
  if (heading > 0 && pointer > end - zone && contentEnd > end) {
    const depth = Math.min(1, (pointer - (end - zone)) / zone);
    return -Math.min(contentEnd - end, Math.ceil(depth * LOOP_EDGE_MAX_SPEED));
  }
  return 0;
}

/**
 * How far, in screen pixels, a dragged loop handle's pointer must turn back before it
 * counts as heading the other way, so a hand settling or a cursor held against the
 * screen's edge does not stop the scrolling.
 */
const LOOP_HEADING_TOLERANCE = 6;

/** Which way a dragged handle's pointer is heading along one axis, and how far it got that way. */
export interface LoopHeading {
  /** -1 toward the start, 1 toward the end, 0 before it has gone either way. */
  heading: number;
  /** Where the pointer turned or furthest went in the heading. */
  turn: number;
}

/** The heading after the pointer moved to `position`. */
export function nextLoopHeading(previous: LoopHeading, position: number): LoopHeading {
  const { heading, turn } = previous;
  if (heading !== 0 && (position - turn) * heading >= 0) {
    return position === turn ? previous : { heading, turn: position };
  }
  if (Math.abs(position - turn) <= LOOP_HEADING_TOLERANCE) return previous;
  return { heading: Math.sign(position - turn), turn: position };
}

/**
 * A frame's scroll `step` along one axis, cut short once the furthest a dragged handle can
 * go, [low, high] on screen, is inside the view [start, end]: the start handle stops a
 * measure before the end handle, so the view scrolls no further toward the end than to
 * show that, and likewise the end handle toward the start.
 */
export function loopScrollStepWithinReach(
  step: number,
  handle: LoopHandle,
  low: number,
  high: number,
  start: number,
  end: number,
): number {
  if (handle === "start" && step < 0) return Math.max(step, Math.min(0, end - high));
  if (handle === "end" && step > 0) return Math.min(step, Math.max(0, start - low));
  return step;
}

/**
 * How far to move the document along one axis so [low, high] lies inside [start, end],
 * keeping its start in view when it does not fit.
 */
export function revealOffset(low: number, high: number, start: number, end: number): number {
  if (low < start || high - low > end - start) return start - low;
  if (high > end) return end - high;
  return 0;
}

export function centeredPlaybackX(
  momentLeft: number,
  momentRight: number,
  scale: number,
  viewportWidth: number,
): number {
  return viewportWidth / 2 - ((momentLeft + momentRight) / 2) * scale;
}

interface PageOverlayProps {
  page: DocumentPage;
  geometry: PageNoteGeometry | undefined;
  selected: VisualGroupRef | null;
  highlightAll: boolean;
  showOriginalNoteheadContours: boolean;
  showDetectedNoteheadContours: boolean;
  showRefinedNoteheadContours: boolean;
  showRawStemContours: boolean;
  showDiagnosticVisualGroups: boolean;
  showUnsupportedRests: boolean;
  showValueMismatches: boolean;
  playbackActive: boolean;
  playbackGroupIds: readonly string[];
  realtimePlayhead?: RealtimePlayhead | null;
  realtimePlayheadEnabled?: boolean;
  /** Pitch names beside the highlighted notes. */
  showNoteLabels?: boolean;
}

interface VisualGroupLayerProps {
  group: VisualGroup;
  selected: boolean;
  playback: boolean;
  /** The page prints a different value than was recognized for this note. */
  valueMismatch?: boolean;
  showOriginalNoteheadContours: boolean;
  showDetectedNoteheadContours: boolean;
  showRefinedNoteheadContours: boolean;
  showRawStemContours: boolean;
}

const VisualGroupLayer = memo(function VisualGroupLayer({
  group,
  selected,
  playback,
  valueMismatch = false,
  showOriginalNoteheadContours,
  showDetectedNoteheadContours,
  showRefinedNoteheadContours,
  showRawStemContours,
}: VisualGroupLayerProps) {
  const fittedNoteheads = (group.notehead_ellipses?.length ?? 0) > 0;
  return (
    <g
      className={`visual-group${selected ? " selected" : ""}${playback ? " playback-selected" : ""}`}
      data-visual-group-id={group.visual_group_id}
      data-visual-status={group.visual_status}
      data-diagnostic-highlight={
        group.visual_status === "diagnostic" || valueMismatch ? "halo" : undefined
      }
      data-value-mismatch={valueMismatch ? "true" : undefined}
      data-playback-selected={playback ? "true" : undefined}
    >
      {fittedNoteheads && !showOriginalNoteheadContours
        ? group.notehead_ellipses?.map((ellipse, index) => (
            <ellipse
              key={`ellipse-${index}`}
              cx={ellipse.center[0]}
              cy={ellipse.center[1]}
              rx={ellipse.rx}
              ry={ellipse.ry}
              transform={`rotate(${ellipse.angle} ${ellipse.center[0]} ${ellipse.center[1]})`}
            />
          ))
        : group.notehead_contours.map((contour, index) => (
            <polygon key={`notehead-${index}`} points={pointsToSvg(contour)} />
          ))}
      {showDetectedNoteheadContours
        ? group.detected_notehead_contours?.map((contour, index) => (
            <polygon
              key={`detected-notehead-${index}`}
              className="detected-notehead-contour"
              points={pointsToSvg(contour)}
            />
          ))
        : null}
      {showRefinedNoteheadContours
        ? group.refined_notehead_contours?.map((contour, index) => (
            <polygon
              key={`refined-notehead-${index}`}
              className="refined-notehead-contour"
              points={pointsToSvg(contour)}
            />
          ))
        : null}
      {group.stem_contours.map((contour, index) => (
        <polygon key={`stem-${index}`} points={pointsToSvg(contour)} />
      ))}
      {showRawStemContours
        ? group.detected_stem_contours?.map((contour, index) => (
            <polyline
              key={`detected-stem-${index}`}
              className="detected-stem-contour"
              points={pointsToSvg(contour)}
            />
          ))
        : null}
    </g>
  );
});

const PageOverlay = memo(function PageOverlay({
  page,
  geometry,
  selected,
  highlightAll,
  showOriginalNoteheadContours,
  showDetectedNoteheadContours,
  showRefinedNoteheadContours,
  showRawStemContours,
  showDiagnosticVisualGroups,
  showUnsupportedRests,
  showValueMismatches,
  playbackActive,
  playbackGroupIds,
  realtimePlayhead,
  realtimePlayheadEnabled = false,
  showNoteLabels = true,
}: PageOverlayProps) {
  const diagnosticGroups = useMemo(
    () => pageDiagnosticNoteheads(page, showDiagnosticVisualGroups),
    [page, showDiagnosticVisualGroups],
  );
  const valueMismatchIds = useMemo(
    () =>
      showValueMismatches && page.visualSidecar
        ? valueMismatchGroupIds(page.visualSidecar)
        : NO_GROUP_IDS,
    [page.visualSidecar, showValueMismatches],
  );
  const ghostRests = useMemo(
    () =>
      showUnsupportedRests
        ? (page.visualSidecar?.rest_verification?.rests ?? [])
            .filter((rest) => rest.status === "unsupported")
            .flatMap((rest) => {
              const glyph = restGlyph(rest);
              return glyph ? [{ rest, glyph }] : [];
            })
        : [],
    [page.visualSidecar, showUnsupportedRests],
  );
  const selectedIds = useMemo(
    () => pageHighlightIds(
      geometry,
      selected,
      page.index,
      highlightAll,
      diagnosticGroups,
      playbackActive,
      playbackGroupIds,
    ),
    [
      diagnosticGroups,
      geometry,
      highlightAll,
      page.index,
      playbackActive,
      playbackGroupIds,
      selected,
    ],
  );
  const noteLabels = useMemo(
    () =>
      geometry && showNoteLabels
        ? layoutNoteLabels(geometry, selectedIds, page.width, page.height)
        : [],
    [geometry, page.height, page.width, selectedIds, showNoteLabels],
  );
  const visualGroupsById = useMemo(
    () => new Map(
      page.visualSidecar?.visual_groups
        .filter(isLinkedVisualGroup)
        .map((group) => [group.visual_group_id, group]) ?? [],
    ),
    [page.visualSidecar],
  );
  const visualSelectionKey = playbackActive ? "" : [...selectedIds].sort().join("\u0000");
  const visualGroupLayers = useMemo(() =>
    page.visualSidecar?.visual_groups
      .filter((group) => isSelectableVisualGroup(group, showDiagnosticVisualGroups))
      .sort(
        (first, second) =>
          Number(first.visual_status === "diagnostic") -
          Number(second.visual_status === "diagnostic"),
      )
      .map((group) => (
        <VisualGroupLayer
          key={group.visual_group_id}
          group={group}
          selected={!playbackActive && selectedIds.has(group.visual_group_id)}
          playback={false}
          valueMismatch={valueMismatchIds.has(group.visual_group_id)}
          showOriginalNoteheadContours={showOriginalNoteheadContours}
          showDetectedNoteheadContours={showDetectedNoteheadContours}
          showRefinedNoteheadContours={showRefinedNoteheadContours}
          showRawStemContours={showRawStemContours}
        />
      )) ?? [], [
      page.visualSidecar,
      playbackActive,
      showDetectedNoteheadContours,
      showOriginalNoteheadContours,
      showRawStemContours,
      showRefinedNoteheadContours,
      visualSelectionKey,
      showDiagnosticVisualGroups,
      valueMismatchIds,
    ]);
  const playbackGroupLayers = useMemo(() => {
    if (!playbackActive) return [];
    return playbackGroupIds.flatMap((id) => {
      const group = visualGroupsById.get(id);
      return group ? [(
        <VisualGroupLayer
          key={`playback-${id}`}
          group={group}
          selected
          playback
          showOriginalNoteheadContours={showOriginalNoteheadContours}
          showDetectedNoteheadContours={showDetectedNoteheadContours}
          showRefinedNoteheadContours={showRefinedNoteheadContours}
          showRawStemContours={showRawStemContours}
        />
      )] : [];
    });
  }, [
    playbackActive,
    playbackGroupIds,
    showDetectedNoteheadContours,
    showOriginalNoteheadContours,
    showRawStemContours,
    showRefinedNoteheadContours,
    visualGroupsById,
  ]);
  // Pages without note geometry or a sidecar have nothing to overlay.
  if (!page.visualSidecar && !geometry) return null;
  const sidecar = page.visualSidecar;
  return (
    <svg
      className={`overlay${playbackActive ? " playback-overlay" : ""}`}
      viewBox={`0 0 ${page.width} ${page.height}`}
      aria-hidden="true"
    >
      {realtimePlayheadEnabled || realtimePlayhead?.pageIndex === page.index ? (
        <line
          className="realtime-playhead"
          data-testid="realtime-playhead"
          data-realtime-page={page.index}
          x1={realtimePlayhead?.pageIndex === page.index ? realtimePlayhead.x : 0}
          x2={realtimePlayhead?.pageIndex === page.index ? realtimePlayhead.x : 0}
          y1={realtimePlayhead?.pageIndex === page.index ? realtimePlayhead.y1 : 0}
          y2={realtimePlayhead?.pageIndex === page.index ? realtimePlayhead.y2 : 0}
          style={{ display: realtimePlayhead?.pageIndex === page.index ? undefined : "none" }}
        />
      ) : null}
      {showRawStemContours && sidecar
        ? sidecar.raw_stem_contours?.map((stem, index) => (
            <polyline
              key={`raw-stem-${stem.debug_id}-${index}`}
              className="raw-stem-contour"
              points={pointsToSvg(stem.contour)}
            />
          ))
        : null}
      {visualGroupLayers}
      {ghostRests.length > 0 ? (
        <g className="ghost-rests">
          {ghostRests.map(({ rest, glyph }) => (
            <g
              key={rest.rest_id}
              className={`ghost-rest${rest.position_estimated ? " estimated" : ""}`}
              data-rest-id={rest.rest_id}
              data-rest-reason={rest.reason}
              data-rest-kind={glyph.kind}
            >
              {glyph.fills ? <path className="ghost-rest-fill" d={glyph.fills} /> : null}
              {glyph.strokes ? <path className="ghost-rest-stroke" d={glyph.strokes} /> : null}
            </g>
          ))}
        </g>
      ) : null}
      {playbackGroupLayers}
      <g className="note-label-connectors">
        {noteLabels.map((label) => (
          <line
            key={`connector-${label.key}`}
            x1={label.anchor[0]}
            y1={label.anchor[1]}
            x2={label.connector[0]}
            y2={label.connector[1]}
          />
        ))}
      </g>
      <g className="note-labels">
        {noteLabels.map((label) => (
          <g
            key={label.key}
            className="note-label"
            data-musicxml-id={label.musicXmlId}
            data-visual-group-id={label.visualGroupId}
            data-label-x={label.x}
            data-label-y={label.y}
            data-label-width={label.width}
            data-label-height={label.height}
          >
            <rect
              x={label.x}
              y={label.y}
              width={label.width}
              height={label.height}
              rx={label.fontSize * 0.16}
            />
            <text
              x={label.x + label.width / 2}
              y={label.y + label.height / 2}
              fontSize={label.fontSize}
            >
              {label.text}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
});

/** An engraved MusicXML page, coloured where the overlay would highlight a PDF page. */
const EngravedPage = memo(function EngravedPage({
  surface,
  geometry,
  selected,
  highlightAll,
  playbackActive,
  playbackGroupIds,
  noteKeys,
  noteKind,
  hoverKeys,
  hoverKind,
  still,
  far,
}: {
  surface: MusicXmlPage;
  geometry: PageNoteGeometry | undefined;
  selected: VisualGroupRef | null;
  highlightAll: boolean;
  playbackActive: boolean;
  playbackGroupIds: readonly string[];
  /** Notes coloured `noteKind` in place of any other highlight, while playback is stopped. */
  noteKeys: readonly string[];
  noteKind: HighlightKind;
  /** Notes drawn `hoverKind` over everything else, without their stems. */
  hoverKeys: readonly string[];
  hoverKind: HighlightKind;
  /** Drawn as one image, with `noteKeys` drawn over it. */
  still: boolean;
  /**
   * Far from the view: drawn as its image once that is ready, even during playback, whose
   * highlights it cannot show; it is drawn live again before it comes into view.
   */
  far: boolean;
}) {
  const highlighted = useMemo(
    () => !playbackActive && noteKeys.length > 0
      ? new Set(noteKeys)
      : pageHighlightIds(geometry, selected, surface.index, highlightAll, [], playbackActive, playbackGroupIds),
    [geometry, highlightAll, noteKeys, playbackActive, playbackGroupIds, selected, surface.index],
  );
  // The image is decoded before it is shown, so going into the still view never flashes.
  const image = usePageImage(surface, (still && !playbackActive) || far);
  return (
    <>
      {/* Under a ready image the page is not drawn again as SVG: thousands of elements,
          for nothing. Without one, it is, in the same frame the image goes. */}
      {image === null ? (
        <div className="musicxml-page-live">
          <MusicXmlPageSurface
            page={surface}
            highlighted={highlighted}
            highlightKind={playbackActive ? "playback" : noteKeys.length > 0 ? noteKind : "selected"}
          />
        </div>
      ) : null}
      {image ? (
        <>
          <MusicXmlPageImage page={surface} url={image} />
          {noteKeys.length > 0 ? <MusicXmlNoteMarks page={surface} keys={noteKeys} kind={noteKind} /> : null}
        </>
      ) : null}
      {hoverKeys.length > 0 ? <MusicXmlNoteMarks page={surface} keys={hoverKeys} kind={hoverKind} stems={false} /> : null}
    </>
  );
});

/**
 * While `open`, a press anywhere outside `area`, the popover with the button that opens
 * it, calls `close`. A field in it being typed in loses focus first, so what it holds is
 * taken before the popover goes.
 */
function useCloseOnPressOutside(open: boolean, area: RefObject<HTMLElement | null>, close: () => void) {
  const latestClose = useRef(close);
  latestClose.current = close;
  useEffect(() => {
    if (!open) return;
    function closeOnPressOutside(event: PointerEvent) {
      const element = area.current;
      if (!element || (event.target instanceof Node && element.contains(event.target))) return;
      const focused = window.document.activeElement;
      if (focused instanceof HTMLElement && element.contains(focused)) focused.blur();
      latestClose.current();
    }
    window.addEventListener("pointerdown", closeOnPressOutside, true);
    return () => window.removeEventListener("pointerdown", closeOnPressOutside, true);
  }, [open, area]);
}

export function DocumentViewer({
  documentKey,
  pages: documentPages,
  noteGeometry,
  selectedGroup,
  highlightAllNotes,
  showOriginalNoteheadContours,
  showDetectedNoteheadContours,
  showRefinedNoteheadContours,
  showRawStemContours,
  showDiagnosticVisualGroups = false,
  showUnsupportedRests = false,
  showValueMismatches = false,
  playbackActive,
  playbackNoteSoundsEnabled,
  playbackAvailable,
  playbackMoment,
  playbackMode = "note-by-note",
  playbackStatus,
  realtimeAvailable = false,
  realtimePlayhead = null,
  getRealtimePlayhead,
  realtimePlayheadAnimating = false,
  realtimePlayheadRevision,
  realtimeGroupIdsByPage,
  tempoBpm = 120,
  tempoMultiplier = 1,
  practiceHand = "both",
  practicedHandSoundEnabled = true,
  otherHandSoundEnabled = false,
  noteHighwayEnabled = false,
  noteHighwayVisible = false,
  systemReachBottom,
  onHighwayClearChange,
  listenFeedback,
  realtimeWaitEnabled = false,
  realtimeWaiting = false,
  loopMode = false,
  loop = null,
  loopPass = 1,
  loopPlaying = false,
  loopDimOutside = true,
  loopRestart = DEFAULT_LOOP_RESTART,
  onLoopRestartChange,
  loopCountInAvailable = true,
  onLoopToggle,
  onLoopChange,
  onLoopDragChange,
  initialViewportTransform,
  onViewportTransformChange,
  onPlaybackCommand,
  onPlaybackModeChange,
  onTempoMultiplierChange,
  onNoteHighwayToggle,
  onPracticeHandChange,
  onPracticedHandSoundChange,
  onOtherHandSoundChange,
  onSelectGroup,
  onRetryPage,
  toolbarExtra,
  framed = false,
  playbackHeld = false,
  renderPageExtra,
  footer,
  noteHighlight = null,
  hoverHighlight = null,
  onHoverGroup,
  followMoment = null,
  stillPages = false,
  playbackLocked = false,
}: DocumentViewerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const activePointers = useRef(new Map<number, PointerState>());
  const dragStart = useRef<{ x: number; y: number; transform: ViewportTransform } | null>(null);
  const pinchStart = useRef<{
    distance: number;
    midpoint: VisualPoint;
    transform: ViewportTransform;
  } | null>(null);
  const autoFitMarker = useRef<string | null>(initialViewportTransform ? `${documentKey}:restored` : null);
  const transformRef = useRef(initialViewportTransform ?? DEFAULT_VIEWPORT_TRANSFORM);
  const layoutRef = useRef({ width: 1, height: 1 });
  const pendingTransform = useRef<ViewportTransform | null>(null);
  const transformFrame = useRef<number | null>(null);
  const onViewportTransformChangeRef = useRef(onViewportTransformChange);
  onViewportTransformChangeRef.current = onViewportTransformChange;
  const [transform, setTransform] = useState<ViewportTransform>(
    initialViewportTransform ?? DEFAULT_VIEWPORT_TRANSFORM,
  );
  const [isPointerPanning, setIsPointerPanning] = useState(false);
  const [tempoPopoverOpen, setTempoPopoverOpen] = useState(false);
  const [handSoundMenuOpen, setHandSoundMenuOpen] = useState(false);
  const [loopMenuOpen, setLoopMenuOpen] = useState(false);
  // Playback's menus close when its controls are turned off.
  useEffect(() => {
    if (!playbackLocked) return;
    setTempoPopoverOpen(false);
    setHandSoundMenuOpen(false);
    setLoopMenuOpen(false);
  }, [playbackLocked]);
  const tempoControlRef = useRef<HTMLDivElement | null>(null);
  const handSoundControlRef = useRef<HTMLDivElement | null>(null);
  const loopControlRef = useRef<HTMLDivElement | null>(null);
  const realtimeUnavailableTooltipId = useId();
  const tempoPercentage = Math.round(tempoMultiplier * 100);
  const [tempoPercentageText, setTempoPercentageText] = useState(String(tempoPercentage));
  const tempoInputFocused = useRef(false);
  const effectiveStatus: PlaybackStatus = playbackStatus ??
    (playbackActive ? "note-by-note" : "inactive");
  const effectivelyActive = effectiveStatus !== "inactive";
  // Realtime highlights notes as they sound; their names would only clutter the score.
  const realtimeRunning = playbackMode === "realtime" && effectivelyActive;
  const primaryLabel = effectiveStatus === "playing"
    ? "Pause"
    : effectiveStatus === "paused"
      ? "Resume"
      : effectiveStatus === "note-by-note"
        ? "Stop playback"
        : "Play";
  const primaryIcon = effectiveStatus === "playing"
    ? <PauseIcon />
    : effectiveStatus === "note-by-note"
      ? <StopIcon />
      : <PlayIcon />;
  const pages = useMemo(
    () => documentPages.filter((page) => page.status !== "skipped"),
    [documentPages],
  );
  const geometryByPage = useMemo(() => noteGeometryByPage(noteGeometry), [noteGeometry]);
  const firstSizedPage = pages.find(
    (page) => page.status === "loading" || page.status === "complete",
  );
  const displayPages = useMemo(
    () =>
      pages.map((page) => {
        const useKnownPageSize =
          firstSizedPage && page.status !== "loading" && page.status !== "complete";
        return {
          page,
          width: useKnownPageSize ? firstSizedPage.width : page.width,
          height: useKnownPageSize ? firstSizedPage.height : page.height,
        };
      }),
    [firstSizedPage, pages],
  );
  const listenActive = ["initializing", "listening", "paused"].includes(
    listenFeedback.lifecycle.state,
  );
  const listenStatus = useMemo(() => {
    const lifecycle = listenFeedback.lifecycle;
    const inputLabel = lifecycle.inputSource === "midi" ? "MIDI input" : "Microphone";
    if (lifecycle.state === "error") return `Listen error: ${lifecycle.error ?? "Unknown error"}`;
    if (lifecycle.state === "initializing") {
      const input = lifecycle.input === "ready"
        ? `${inputLabel} ready`
        : `Starting ${inputLabel.toLowerCase()}`;
      const analysis = lifecycle.analysis === "ready"
        ? "Recognition ready"
        : "Starting recognition";
      return `${input} · ${analysis}`;
    }
    if (lifecycle.state === "paused") return "Listening paused while the target chord plays";
    if (lifecycle.state !== "listening") return null;
    if (playbackMode === "realtime") {
      const playing = listenFeedback.recognizedActivePitches
        .map(({ midi }) => midiToPitchName(midi))
        .join(" ");
      const next = listenFeedback.targetPitches.map(midiToPitchName).join(" ");
      return [
        `${inputLabel} ready`,
        next ? `Next ${next}` : "",
        playing ? `Playing ${playing}` : "Waiting for notes",
      ].filter(Boolean).join(" · ");
    }
    const target = listenFeedback.targetPitches.map(midiToPitchName).join(" ") || "no pitched notes";
    const heard = listenFeedback.detectedTargetPitches.map(midiToPitchName).join(" ");
    const extras = listenFeedback.extraPitches.map(midiToPitchName).join(" ");
    const targetSignals = listenFeedback.targetPitchConfidences
      .map(({ midi, confidence }) => `${midiToPitchName(midi)} ${Math.round(confidence * 100)}%`)
      .join(" ");
    const processing = listenFeedback.processingTimeMs === null
      ? ""
      : ` · ${Math.round(listenFeedback.processingTimeMs)} ms analysis`;
    return [
      `${inputLabel} ready · Target ${target}`,
      heard ? `Heard ${heard}` : "Waiting for a fresh onset",
      extras ? `Extra ${extras}` : "",
      targetSignals ? `Signal ${targetSignals}` : "",
    ].filter(Boolean).join(" · ") + processing;
  }, [listenFeedback, playbackMode]);
  const scoreSystems = useMemo(() => loopSystems(noteGeometry), [noteGeometry]);
  const scoreMeasureCount = loopMeasureCount(scoreSystems);
  const [loopDrag, setLoopDrag] = useState<{
    handle: LoopHandle;
    pointerId: number;
    region: LoopRegion;
  } | null>(null);
  const [loopHover, setLoopHover] = useState<LoopHandle | null>(null);
  const shownLoop = loop ? loopDrag?.region ?? loop : null;
  const loopView = useMemo(() => {
    if (!shownLoop) return null;
    const segments = loopSegments(scoreSystems, shownLoop);
    // The label goes on the widest part of a loop that spans several systems.
    const labelSegment = segments.reduce<(typeof segments)[number] | null>(
      (widest, segment) =>
        !widest || segment.right - segment.left > widest.right - widest.left ? segment : widest,
      null,
    );
    return { region: shownLoop, segments, labelSegment };
  }, [scoreSystems, shownLoop?.startMeasure, shownLoop?.endMeasure]);
  const loopLatest = useRef({
    loop,
    loopDrag,
    onLoopChange,
    scoreSystems,
    scoreMeasureCount,
    displayPages,
    scheduleTransform,
    scoreViewBottom,
  });
  loopLatest.current = {
    loop,
    loopDrag,
    onLoopChange,
    scoreSystems,
    scoreMeasureCount,
    displayPages,
    scheduleTransform,
    scoreViewBottom,
  };
  // Where a dragged handle's pointer is, and the frame that scrolls the view under it.
  const loopPointer = useRef<{ x: number; y: number } | null>(null);
  // Which way the pointer is heading along each axis.
  const loopHeading = useRef<{ x: LoopHeading; y: LoopHeading }>({
    x: { heading: 0, turn: 0 },
    y: { heading: 0, turn: 0 },
  });
  const loopScrollFrame = useRef<number | null>(null);
  const followLoopPointer = useRef(() => undefined as void);
  // Detaches the listeners of the drag under way; ends that drag.
  const endLoopDrag = useRef(() => undefined as void);
  const finishLoopDrag = useRef((_commit: boolean) => undefined as void);
  const revealLoopBoundary = useRef((_region: LoopRegion, _handle: LoopHandle) => undefined as void);
  const shownLoopBefore = useRef<LoopRegion | null>(null);
  // When a loop end last moved, so realtime following leaves the view on it a while.
  const loopEditedAt = useRef(Number.NEGATIVE_INFINITY);
  // When a handle was last dropped: the highway coming back must not pull the view away.
  const loopDroppedAt = useRef(Number.NEGATIVE_INFINITY);
  const loopDragging = loopDrag !== null;
  const loopDraggingBefore = useRef(false);
  useEffect(() => {
    if (loopDragging === loopDraggingBefore.current) return;
    loopDraggingBefore.current = loopDragging;
    if (!loopDragging) loopDroppedAt.current = performance.now();
    onLoopDragChange?.(loopDragging);
  }, [loopDragging]);
  useEffect(() => () => onLoopDragChange?.(false), []);
  useEffect(() => {
    if (!loop) {
      finishLoopDrag.current(false);
      setLoopHover(null);
    }
  }, [loop]);
  useEffect(() => () => finishLoopDrag.current(false), []);
  // The view moved under a held handle, by edge scrolling or the wheel: the handle
  // follows the pointer to the barline now beneath it.
  useEffect(() => {
    if (loopLatest.current.loopDrag) followLoopPointer.current();
  }, [transform]);
  // A loop end moved from the keyboard, a shortcut or a dropped handle comes into view,
  // so a loop can be stretched past what the view shows.
  useEffect(() => {
    const before = shownLoopBefore.current;
    shownLoopBefore.current = loop ?? null;
    if (!loop || !before || loopLatest.current.loopDrag) return;
    if (loop.endMeasure !== before.endMeasure || loop.startMeasure !== before.startMeasure) {
      loopEditedAt.current = performance.now();
    }
    if (loop.endMeasure !== before.endMeasure) revealLoopBoundary.current(loop, "end");
    else if (loop.startMeasure !== before.startMeasure) revealLoopBoundary.current(loop, "start");
  }, [loop?.startMeasure, loop?.endMeasure]);
  // Stable, so the page layers re-render only when what they draw changes.
  const loopHandleEvents = useMemo<LoopHandleEvents>(() => {
    const screenSystems = (): ScreenLoopSystem[] => {
      const { scoreSystems: systems, displayPages: shown } = loopLatest.current;
      return systems.flatMap((system) => {
        const rect = pageRefs.current.get(system.pageIndex)?.getBoundingClientRect();
        const page = shown.find((candidate) => candidate.page.index === system.pageIndex);
        if (!rect || !page || page.width <= 0) return [];
        const pixels = rect.width / page.width;
        return [{
          top: rect.top + system.top * pixels,
          bottom: rect.top + system.bottom * pixels,
          firstMeasure: system.firstMeasure,
          barlines: system.barlines.map((x) => rect.left + x * pixels),
        }];
      });
    };
    const followPointer = () => {
      const { loopDrag: drag, scoreMeasureCount: count } = loopLatest.current;
      const pointer = loopPointer.current;
      if (!drag || !pointer) return;
      const region = draggedLoopRegion(
        drag.region,
        drag.handle,
        screenSystems(),
        pointer.x,
        pointer.y,
        count,
        LOOP_HANDLE_REACH,
      );
      if (region !== drag.region) {
        const next = { ...drag, region };
        loopLatest.current.loopDrag = next;
        setLoopDrag(next);
      }
    };
    followLoopPointer.current = followPointer;
    const stopScrolling = () => {
      if (loopScrollFrame.current !== null) cancelAnimationFrame(loopScrollFrame.current);
      loopScrollFrame.current = null;
    };
    // The whole of a handle on `boundary`, grip tab and all, with some room around it,
    // from the stage's corner, and the system it is drawn on.
    const handleOnScreen = (boundary: number, handle: LoopHandle, stage: DOMRect) => {
      const { scoreSystems: systems, displayPages: shown } = loopLatest.current;
      const placement = loopBoundaryPlacement(systems, boundary, handle);
      const rect = placement ? pageRefs.current.get(placement.system.pageIndex)?.getBoundingClientRect() : null;
      const page = placement ? shown.find((candidate) => candidate.page.index === placement.system.pageIndex) : null;
      if (!placement || !rect || !page || page.width <= 0) return null;
      const pixels = rect.width / page.width;
      const x = rect.left - stage.left + placement.x * pixels;
      return {
        system: placement.system,
        left: x - LOOP_SCROLL_PADDING,
        right: x + LOOP_SCROLL_PADDING,
        top: rect.top - stage.top + placement.system.top * pixels - LOOP_HANDLE_REACH.above - LOOP_SCROLL_PADDING / 2,
        bottom: rect.top - stage.top + placement.system.bottom * pixels + LOOP_HANDLE_REACH.below + LOOP_SCROLL_PADDING / 2,
      };
    };
    // While the pointer holds a handle near an edge of the view, the score scrolls on
    // under it, and the handle follows to the barlines that come into view.
    const scrollFrame = () => {
      loopScrollFrame.current = null;
      const { loopDrag: drag, scheduleTransform: schedule, scoreViewBottom: viewBottom } = loopLatest.current;
      const pointer = loopPointer.current;
      const stage = stageRef.current?.getBoundingClientRect();
      if (!drag || !pointer || !stage) return;
      const current = transformRef.current;
      const { width, height } = layoutRef.current;
      let dx = loopEdgeScrollStep(
        pointer.x - stage.left,
        0,
        stage.width,
        current.x - LOOP_SCROLL_PADDING,
        current.x + width * current.scale + LOOP_SCROLL_PADDING,
        loopHeading.current.x.heading,
      );
      let dy = loopEdgeScrollStep(
        pointer.y - stage.top,
        0,
        viewBottom(),
        current.y - LOOP_SCROLL_PADDING,
        current.y + height * current.scale + LOOP_SCROLL_PADDING,
        loopHeading.current.y.heading,
      );
      // Past the barline a measure from the other handle there is nothing to drag to.
      const { region, handle } = drag;
      const limit = handle === "start" ? region.endMeasure - 1 : region.startMeasure + 1;
      const reach = handleOnScreen(limit, handle, stage);
      if (reach) {
        dy = loopScrollStepWithinReach(dy, handle, reach.top, reach.bottom, 0, viewBottom());
        // Across, only while the handle is on that barline's system: on another, all of
        // its own system's width is still within reach.
        const held = handleOnScreen(handle === "start" ? region.startMeasure : region.endMeasure, handle, stage);
        if (held?.system === reach.system) {
          dx = loopScrollStepWithinReach(dx, handle, reach.left, reach.right, 0, stage.width);
        }
      }
      if (dx === 0 && dy === 0) return;
      schedule((latest) => ({ ...latest, x: latest.x + dx, y: latest.y + dy }));
      followPointer();
      loopScrollFrame.current = requestAnimationFrame(scrollFrame);
    };
    // Moves the document so a boundary the keyboard moved, and its system, are in view.
    const revealBoundary = (region: LoopRegion, handle: LoopHandle) => {
      const { scheduleTransform: schedule, scoreViewBottom: viewBottom } = loopLatest.current;
      const stage = stageRef.current?.getBoundingClientRect();
      const boundary = handle === "start" ? region.startMeasure : region.endMeasure;
      const shown = stage ? handleOnScreen(boundary, handle, stage) : null;
      if (!stage || !shown) return;
      const dx = revealOffset(shown.left, shown.right, 0, stage.width);
      const dy = revealOffset(shown.top, shown.bottom, 0, viewBottom());
      if (dx !== 0 || dy !== 0) schedule((latest) => ({ ...latest, x: latest.x + dx, y: latest.y + dy }));
    };
    revealLoopBoundary.current = revealBoundary;
    /** Ends the drag, keeping the dragged region when `commit` is set. */
    const finish = (commit: boolean) => {
      const { loop: current, loopDrag: drag, onLoopChange: change } = loopLatest.current;
      stopScrolling();
      loopPointer.current = null;
      endLoopDrag.current();
      if (!drag) return;
      const stage = stageRef.current;
      if (stage?.hasPointerCapture(drag.pointerId)) stage.releasePointerCapture(drag.pointerId);
      loopLatest.current.loopDrag = null;
      setLoopDrag(null);
      if (
        commit && current &&
        (drag.region.startMeasure !== current.startMeasure || drag.region.endMeasure !== current.endMeasure)
      ) {
        change?.(drag.region);
      }
    };
    finishLoopDrag.current = finish;
    return {
      onPointerDown(handle: LoopHandle, event: ReactPointerEvent<SVGElement>) {
        const { loop: current } = loopLatest.current;
        const stage = stageRef.current;
        if (!current || !stage || event.button !== 0) return;
        // The handle takes the pointer; the score must not pan or select under it.
        event.stopPropagation();
        event.preventDefault();
        finish(false);
        // The handle is redrawn on whichever page its barline lies, which can unmount the
        // element pressed, so the stage holds the pointer and the window follows it.
        const pointerId = event.pointerId;
        stage.setPointerCapture(pointerId);
        const drag = { handle, pointerId, region: current };
        loopLatest.current.loopDrag = drag;
        loopPointer.current = { x: event.clientX, y: event.clientY };
        loopHeading.current = {
          x: { heading: 0, turn: event.clientX },
          y: { heading: 0, turn: event.clientY },
        };
        setLoopDrag(drag);
        const move = (moved: PointerEvent) => {
          if (moved.pointerId !== pointerId) return;
          // A release the window never saw: the button is already up.
          if (moved.pointerType === "mouse" && (moved.buttons & 1) === 0) {
            finish(true);
            return;
          }
          const heading = loopHeading.current;
          loopHeading.current = {
            x: nextLoopHeading(heading.x, moved.clientX),
            y: nextLoopHeading(heading.y, moved.clientY),
          };
          loopPointer.current = { x: moved.clientX, y: moved.clientY };
          followPointer();
          if (loopScrollFrame.current === null) scrollFrame();
        };
        const up = (released: PointerEvent) => {
          if (released.pointerId === pointerId) finish(true);
        };
        const cancel = (cancelled: PointerEvent) => {
          if (cancelled.pointerId === pointerId) finish(false);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", cancel);
        stage.addEventListener("lostpointercapture", up);
        endLoopDrag.current = () => {
          endLoopDrag.current = () => undefined;
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", cancel);
          stage.removeEventListener("lostpointercapture", up);
        };
      },
      onKeyDown(handle: LoopHandle, event: ReactKeyboardEvent<SVGElement>) {
        const { loop: current, onLoopChange: change, scoreMeasureCount: count } = loopLatest.current;
        if (!current || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        // Arrow keys move the focused handle, not the playhead.
        event.preventDefault();
        event.stopPropagation();
        const boundary = (handle === "start" ? current.startMeasure : current.endMeasure) +
          (event.key === "ArrowLeft" ? -1 : 1);
        const region = moveLoopHandleTo(current, handle, boundary, count);
        if (region !== current) change?.(region);
      },
      onHover(handle: LoopHandle | null) {
        setLoopHover(handle);
      },
    };
  }, []);
  const hasCompletePageRef = useRef(pages.some((page) => page.status === "complete"));
  hasCompletePageRef.current = pages.some((page) => page.status === "complete");

  useEffect(() => {
    if (!tempoPopoverOpen) return;
    function closeTempoPopover(event: KeyboardEvent) {
      if (event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setTempoPopoverOpen(false);
    }
    window.addEventListener("keydown", closeTempoPopover, true);
    return () => window.removeEventListener("keydown", closeTempoPopover, true);
  }, [tempoPopoverOpen]);

  useCloseOnPressOutside(tempoPopoverOpen, tempoControlRef, () => setTempoPopoverOpen(false));
  useCloseOnPressOutside(handSoundMenuOpen, handSoundControlRef, () => setHandSoundMenuOpen(false));
  useCloseOnPressOutside(loopMenuOpen, loopControlRef, () => setLoopMenuOpen(false));

  useEffect(() => {
    if (!loopMenuOpen) return;
    function closeLoopMenu(event: KeyboardEvent) {
      if (event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setLoopMenuOpen(false);
    }
    window.addEventListener("keydown", closeLoopMenu, true);
    return () => window.removeEventListener("keydown", closeLoopMenu, true);
  }, [loopMenuOpen]);

  useEffect(() => {
    if (playbackMode !== "realtime") setTempoPopoverOpen(false);
  }, [playbackMode]);

  useEffect(() => {
    if (practiceHand === "both") setHandSoundMenuOpen(false);
  }, [practiceHand]);

  useEffect(() => {
    if (!handSoundMenuOpen) return;
    function closeHandSoundMenu(event: KeyboardEvent) {
      if (event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setHandSoundMenuOpen(false);
    }
    window.addEventListener("keydown", closeHandSoundMenu, true);
    return () => window.removeEventListener("keydown", closeHandSoundMenu, true);
  }, [handSoundMenuOpen]);

  useEffect(() => {
    if (!tempoInputFocused.current || !tempoPopoverOpen) {
      setTempoPercentageText(String(tempoPercentage));
    }
  }, [tempoPercentage, tempoPopoverOpen]);

  function commitTempoInput(): void {
    const percentage = committedTempoPercentage(tempoPercentageText);
    if (percentage === null) {
      setTempoPercentageText(String(tempoPercentage));
      return;
    }
    setTempoPercentageText(String(percentage));
    onTempoMultiplierChange?.(percentage / 100);
  }

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !getRealtimePlayhead) return;
    const lines = new Map<number, SVGLineElement>();
    for (const line of Array.from(stage.querySelectorAll<SVGLineElement>(".realtime-playhead"))) {
      const pageIndex = Number(line.dataset.realtimePage);
      if (Number.isInteger(pageIndex)) lines.set(pageIndex, line);
    }
    let animationFrame: number | null = null;
    let visibleLine: SVGLineElement | null = null;
    let visibleSystem = "";

    const updatePlayhead = () => {
      const playhead = getRealtimePlayhead();
      const line = playhead ? lines.get(playhead.pageIndex) ?? null : null;
      if (line !== visibleLine) {
        if (visibleLine) visibleLine.style.display = "none";
        visibleLine = line;
        visibleSystem = "";
        if (visibleLine) visibleLine.style.display = "";
      }
      if (line && playhead) {
        const system = `${playhead.y1}:${playhead.y2}`;
        if (system !== visibleSystem) {
          line.setAttribute("y1", String(playhead.y1));
          line.setAttribute("y2", String(playhead.y2));
          visibleSystem = system;
        }
        line.style.transform = `translate3d(${playhead.x}px, 0, 0)`;
      }
    };
    const animate = () => {
      updatePlayhead();
      animationFrame = requestAnimationFrame(animate);
    };

    updatePlayhead();
    if (realtimePlayheadAnimating) animationFrame = requestAnimationFrame(animate);
    return () => {
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      if (visibleLine) visibleLine.style.display = "none";
    };
  }, [documentKey, getRealtimePlayhead, pages, realtimePlayheadAnimating, realtimePlayheadRevision]);

  /**
   * Where, from the top of the view, the score stops being visible during playback: the
   * note highway or the keyboard covers what lies below.
   */
  function scoreViewBottom(): number {
    const stage = stageRef.current;
    const rect = stageBox(stage);
    if (!stage || !rect) return 0;
    const keyboardHeight = Math.min(210, Math.max(150, window.innerHeight * 0.24));
    // The highway is positioned against the workspace, which this viewer fills.
    const viewerRect = stageBoxRef.current?.viewer ?? stage.parentElement?.getBoundingClientRect() ?? rect;
    const obscuredFrom = noteHighwayVisible
      ? viewerRect.top + viewerRect.height * NOTE_HIGHWAY_TOP_FRACTION - rect.top
      : rect.height - keyboardHeight - 20;
    return Math.max(rect.height * 0.12 + 80, obscuredFrom);
  }

  /**
   * The stage's box and the viewer's, measured when either is resized. Reading them from
   * the DOM on every playhead or cursor move would force a layout of the whole score.
   */
  const stageBoxRef = useRef<{ stage: DOMRect; viewer: DOMRect } | null>(null);
  useEffect(() => {
    const stage = stageRef.current;
    const viewer = stage?.parentElement;
    if (!stage || !viewer || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      stageBoxRef.current = { stage: stage.getBoundingClientRect(), viewer: viewer.getBoundingClientRect() };
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(viewer);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      stageBoxRef.current = null;
    };
  }, []);
  function stageBox(stage: HTMLDivElement | null): DOMRect | undefined {
    return stageBoxRef.current?.stage ?? stage?.getBoundingClientRect();
  }

  function publishTransform(next: ViewportTransform) {
    if (hasCompletePageRef.current) onViewportTransformChangeRef.current?.(next);
  }

  function constrainTransform(next: ViewportTransform): ViewportTransform {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return next;
    return constrainViewportTransform(
      next,
      rect.width,
      rect.height,
      layoutRef.current.width,
      layoutRef.current.height,
    );
  }

  function commitTransform(next: ViewportTransform) {
    if (transformFrame.current !== null) cancelAnimationFrame(transformFrame.current);
    transformFrame.current = null;
    pendingTransform.current = null;
    const constrained = constrainTransform(next);
    transformRef.current = constrained;
    setTransform(constrained);
    publishTransform(constrained);
  }

  function scheduleTransform(update: (current: ViewportTransform) => ViewportTransform) {
    const current = pendingTransform.current ?? transformRef.current;
    pendingTransform.current = constrainTransform(update(current));
    if (transformFrame.current !== null) return;
    transformFrame.current = requestAnimationFrame(() => {
      transformFrame.current = null;
      const next = pendingTransform.current;
      pendingTransform.current = null;
      if (!next) return;
      transformRef.current = next;
      setTransform(next);
      publishTransform(next);
    });
  }

  useEffect(
    () => () => {
      if (transformFrame.current !== null) cancelAnimationFrame(transformFrame.current);
      const latestTransform = pendingTransform.current ?? transformRef.current;
      publishTransform(latestTransform);
    },
    [],
  );

  const layout = useMemo(
    () => ({
      width: Math.max(1, ...displayPages.map((displayPage) => displayPage.width)),
      height:
        displayPages.reduce((total, displayPage) => total + displayPage.height, 0) +
        PAGE_GAP * Math.max(0, displayPages.length - 1),
    }),
    [displayPages],
  );
  layoutRef.current = layout;
  const firstRealPage = pages.find((page) => page.status === "complete");
  const autoFitPhase = firstRealPage
    ? `${documentKey}:complete`
    : `${documentKey}:loading:${layout.width}:${layout.height}`;

  function fitWidth() {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = clampScale((rect.width - 64) / layout.width);
    commitTransform({ scale, x: (rect.width - layout.width * scale) / 2, y: 32 });
  }

  // Before the page is painted, so a score opens at its fitted zoom rather than drawn first at
  // the default and then refitted.
  useLayoutEffect(() => {
    activePointers.current.clear();
    dragStart.current = null;
    pinchStart.current = null;
    autoFitMarker.current = initialViewportTransform ? `${documentKey}:restored` : null;
    setIsPointerPanning(false);
    commitTransform(initialViewportTransform ?? DEFAULT_VIEWPORT_TRANSFORM);
  }, [documentKey]);

  useLayoutEffect(() => {
    if (initialViewportTransform || pages.length === 0 || autoFitMarker.current === autoFitPhase) return;
    autoFitMarker.current = autoFitPhase;
    fitWidth();
  }, [autoFitPhase, initialViewportTransform, pages.length]);

  function fitPage() {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || pages.length === 0) return;
    const page =
      pages.find((candidate) => candidate.index === selectedGroup?.pageIndex) ?? firstRealPage ?? pages[0];
    const displayPage = displayPages.find((candidate) => candidate.page.index === page.index);
    if (!displayPage) return;
    const pagePosition = displayPages.indexOf(displayPage);
    const pageTop = displayPages
      .slice(0, pagePosition)
      .reduce((total, candidate) => total + candidate.height + PAGE_GAP, 0);
    const scale = clampScale(
      Math.min((rect.width - 64) / displayPage.width, (rect.height - 64) / displayPage.height),
    );
    commitTransform({
      scale,
      x: (rect.width - layout.width * scale) / 2,
      y: (rect.height - displayPage.height * scale) / 2 - pageTop * scale,
    });
  }

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      if (event.ctrlKey) {
        const rect = stage?.getBoundingClientRect();
        if (!rect) return;
        const cursorX = event.clientX - rect.left;
        const cursorY = event.clientY - rect.top;
        scheduleTransform((current) => {
          // Precision touchpads report pinch as Ctrl + wheel. Their deltas are
          // much smaller than mouse-wheel deltas, hence the higher sensitivity.
          const scale = clampScale(current.scale * Math.exp(-event.deltaY * 0.01));
          const documentX = (cursorX - current.x) / current.scale;
          const documentY = (cursorY - current.y) / current.scale;
          return {
            scale,
            x: cursorX - documentX * scale,
            y: cursorY - documentY * scale,
          };
        });
        return;
      }
      scheduleTransform((current) => ({
        ...current,
        x: current.x - event.deltaX,
        y: current.y - event.deltaY,
      }));
    }

    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, []);

  function updatePointer(event: React.PointerEvent<HTMLDivElement>) {
    activePointers.current.set(event.pointerId, {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    });
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsPointerPanning(false);
    updatePointer(event);
    const pointers = Array.from(activePointers.current.values());
    if (pointers.length === 1) {
      dragStart.current = { x: event.clientX, y: event.clientY, transform };
      pinchStart.current = null;
    } else if (pointers.length === 2) {
      dragStart.current = null;
      pinchStart.current = {
        distance: pointerDistance(pointers[0], pointers[1]),
        midpoint: midpoint(pointers[0], pointers[1]),
        transform,
      };
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!activePointers.current.has(event.pointerId)) {
      if (event.pointerType !== "touch") hoverAt(event.clientX, event.clientY);
      return;
    }
    hoverAt(null);
    updatePointer(event);
    const pointers = Array.from(activePointers.current.values());
    if (pointers.length === 1 && dragStart.current) {
      const start = dragStart.current;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_MOVE_TOLERANCE) {
        setIsPointerPanning(true);
      }
      scheduleTransform(() => ({
        scale: start.transform.scale,
        x: start.transform.x + event.clientX - start.x,
        y: start.transform.y + event.clientY - start.y,
      }));
    } else if (pointers.length === 2 && pinchStart.current && pinchStart.current.distance > 0) {
      const start = pinchStart.current;
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const nextMidpoint = midpoint(pointers[0], pointers[1]);
      const scale = clampScale(
        start.transform.scale * (pointerDistance(pointers[0], pointers[1]) / start.distance),
      );
      const documentX = (start.midpoint[0] - rect.left - start.transform.x) / start.transform.scale;
      const documentY = (start.midpoint[1] - rect.top - start.transform.y) / start.transform.scale;
      scheduleTransform(() => ({
        scale,
        x: nextMidpoint[0] - rect.left - documentX * scale,
        y: nextMidpoint[1] - rect.top - documentY * scale,
      }));
    }
  }

  // Every move reports what is under the pointer; reporting the same note again changes nothing.
  function hoverAt(clientX: number | null, clientY = 0) {
    onHoverGroup?.(clientX === null ? null : groupAt(clientX, clientY));
  }

  function selectAt(clientX: number, clientY: number) {
    onSelectGroup(groupAt(clientX, clientY));
  }

  function groupAt(clientX: number, clientY: number): VisualGroupRef | null {
    for (const page of pages) {
      const geometry = geometryByPage.get(page.index);
      if (!geometry) continue;
      const element = pageRefs.current.get(page.index);
      const rect = element?.getBoundingClientRect();
      if (!rect || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        continue;
      }
      const point: VisualPoint = [
        ((clientX - rect.left) / rect.width) * page.width,
        ((clientY - rect.top) / rect.height) * page.height,
      ];
      const notehead = noteheadAt(
        geometry,
        pageDiagnosticNoteheads(page, showDiagnosticVisualGroups),
        point,
      );
      return notehead ? { pageIndex: page.index, visualGroupId: notehead.id } : null;
    }
    return null;
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    setIsPointerPanning(false);
    activePointers.current.delete(event.pointerId);
    if (start && activePointers.current.size === 0) {
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      if (moved <= CLICK_MOVE_TOLERANCE) selectAt(event.clientX, event.clientY);
    }
    if (activePointers.current.size === 0) {
      dragStart.current = null;
      pinchStart.current = null;
    }
  }

  // The same score laid out again, as for editing fingers, keeps the bar being followed where
  // it stood on the screen, so the new layout seems to change in place. Before following,
  // which then moves it only if it is now out of sight, as under the editor's status bar.
  const heldInPlace = useRef(false);
  const lastLayout = useRef<{
    key: string;
    pages: typeof pages;
    geometry: typeof geometryByPage;
    width: number;
  } | null>(null);
  useLayoutEffect(() => {
    const previous = lastLayout.current;
    lastLayout.current = { key: documentKey, pages, geometry: geometryByPage, width: layout.width };
    if (!previous || previous.key !== documentKey || previous.pages === pages) return;
    const measure = ((playbackActive ? playbackMoment : null) ?? followMoment)?.measureIndex;
    if (measure === null || measure === undefined) return;
    const before = measureAnchor(previous.pages, previous.geometry, previous.width, measure);
    const after = measureAnchor(pages, geometryByPage, layout.width, measure);
    if (!before || !after) return;
    heldInPlace.current = true;
    const current = transformRef.current;
    const x = current.x + (before[0] - after[0]) * current.scale;
    const y = current.y + (before[1] - after[1]) * current.scale;
    if (Math.abs(x - current.x) > 0.5 || Math.abs(y - current.y) > 0.5) commitTransform({ ...current, x, y });
  }, [pages]);

  // Before the browser paints, so a score laid out again never shows a frame at the old place.
  useLayoutEffect(() => {
    // Playback's moment, or, while it has none yet, as realtime before its first frame, the one asked for.
    const followed = (playbackActive ? playbackMoment : null) ?? followMoment;
    // Just held in place by a new layout, the moment moves only if it is out of sight.
    const held = heldInPlace.current;
    heldInPlace.current = false;
    if (!followed) return;
    // The view is the loop handle's while one is dragged, and in realtime, where the
    // playhead moves on regardless, for a moment after a loop end moved.
    if (loopLatest.current.loopDrag) return;
    if (performance.now() - loopDroppedAt.current < LOOP_EDIT_FOLLOW_HOLD_MS) return;
    if (
      (effectiveStatus === "playing" || effectiveStatus === "paused") &&
      performance.now() - loopEditedAt.current < LOOP_EDIT_FOLLOW_HOLD_MS
    ) return;
    const stage = stageRef.current;
    const page = pages.find((candidate) => candidate.index === followed.pageIndex);
    const rect = stageBox(stage);
    if (!stage || !page || !rect) return;
    const extents = playbackMomentExtents(
      geometryByPage.get(page.index),
      page,
      followed,
      !realtimeRunning,
    );
    if (!extents) return;

    const pageTop = pages
      .filter((candidate) => candidate.index < page.index)
      .reduce((total, candidate) => total + candidate.height + PAGE_GAP, 0);
    const pageLeft = (layout.width - page.width) / 2;
    const verticalPadding = Math.max(18, page.height * 0.018);
    const horizontalPadding = Math.max(18, page.width * 0.02);
    const staffTop = pageTop + extents.system[1] - verticalPadding;
    const staffBottom = pageTop + extents.system[3] + verticalPadding;
    const staffLeft = pageLeft + extents.system[0] - horizontalPadding;
    const staffRight = pageLeft + extents.system[2] + horizontalPadding;
    const momentLeft = pageLeft + extents.momentLeft;
    const momentRight = pageLeft + extents.momentRight;
    const momentContentLeft = pageLeft + extents.contentLeft;
    const momentContentRight = pageLeft + extents.contentRight;
    const current = transformRef.current;
    // A footer, such as the fingering editor's, stands over the score above the keyboard, or,
    // with the note highway there, at the top of the score.
    const footerAtTop = footer && !playbackActive && noteHighwayVisible;
    const safeTop = Math.max(rect.height * 0.12, footerAtTop ? FOOTER_AT_TOP_HEIGHT + 12 : 0);
    const safeBottom = scoreViewBottom() - (footer && !playbackActive && !noteHighwayVisible ? 40 : 0);
    const safeLeft = rect.width * 0.12;
    const safeRight = rect.width * 0.88;
    const screenStaffTop = current.y + staffTop * current.scale;
    const screenStaffBottom = current.y + staffBottom * current.scale;
    const screenStaffLeft = current.x + staffLeft * current.scale;
    const screenStaffRight = current.x + staffRight * current.scale;
    const screenMomentLeft = current.x + momentContentLeft * current.scale;
    const screenMomentRight = current.x + momentContentRight * current.scale;
    let x = current.x;
    let y = current.y;

    // Held in place, the system's notes need only be in sight, not in the comfortable middle.
    // So too under the fingering editor, which stands over playback without moving the score:
    // it scrolls, as playback would, only once the cursor's system is out of sight, under the
    // status strip, the highway or the keyboard.
    const notesTop = current.y + (pageTop + extents.system[1]) * current.scale;
    const notesBottom = current.y + (pageTop + extents.system[3]) * current.scale;
    const outOfSight = stillPages && !playbackActive
      ? notesTop < (footerAtTop ? FOOTER_AT_TOP_HEIGHT : 0) ||
        notesBottom > scoreViewBottom() - (footer && !noteHighwayVisible ? 40 : 0)
      : held
        ? notesTop < 0 || notesBottom > safeBottom
        : screenStaffTop < safeTop || screenStaffBottom > safeBottom;
    if (outOfSight) {
      const documentCenter = (staffTop + staffBottom) / 2;
      y = (safeTop + safeBottom) / 2 - documentCenter * current.scale;
    }
    if (shouldScrollPlaybackHorizontally(
      screenMomentLeft,
      screenMomentRight,
      screenStaffLeft,
      screenStaffRight,
      safeLeft,
      safeRight,
      rect.width,
    )) {
      x = centeredPlaybackX(momentLeft, momentRight, current.scale, rect.width);
    }
    if (Math.abs(x - current.x) > 0.5 || Math.abs(y - current.y) > 0.5) {
      commitTransform({ ...current, x, y });
    }
  }, [
    geometryByPage,
    layout.width,
    noteHighwayVisible,
    pages,
    playbackActive,
    playbackMoment,
    followMoment,
    realtimeRunning,
  ]);

  // An element over a page asked to be in view, such as the finger picker once shown. The
  // overlay asks from its own layout effect, which runs before this viewer's; the scroll is
  // made here, after following the moment, so that following does not take it out again.
  const revealRequest = useRef<Element | null>(null);
  const reveal = useCallback<RevealElement>((element) => {
    revealRequest.current = element;
  }, []);
  useLayoutEffect(() => {
    const element = revealRequest.current;
    revealRequest.current = null;
    const stage = stageRef.current;
    const rect = stageBox(stage);
    if (!element || !stage || !rect || !element.isConnected) return;
    const box = element.getBoundingClientRect();
    // The element is drawn where this render put the score; following may since have moved it.
    const current = transformRef.current;
    const top = box.top - rect.top + current.y - transform.y;
    const bottom = box.bottom - rect.top + current.y - transform.y;
    const margin = 12;
    const footerAtTop = footer && !playbackActive && noteHighwayVisible;
    const safeBottom = scoreViewBottom() - (footer && !playbackActive && !footerAtTop ? 40 : 0) - margin;
    const safeTop = margin + (footerAtTop ? FOOTER_AT_TOP_HEIGHT : 0);
    let dy = 0;
    if (bottom > safeBottom) dy = safeBottom - bottom;
    if (top + dy < safeTop) dy = safeTop - top;
    if (Math.abs(dy) > 0.5) commitTransform({ ...current, y: current.y + dy });
  });

  // The pages in view and a screen's height around them. Only these are drawn live, as SVG,
  // and have what is drawn over them, such as the fingering editor's labels; the rest show
  // their images, so that a long score's thousands of elements are not all made at once, as
  // when it is laid out again for editing fingers. They come alive as the score scrolls to them.
  const pagesNearView = new Set<number>();
  {
    const viewHeight = stageBoxRef.current?.stage.height ?? (typeof window === "undefined" ? 1000 : window.innerHeight);
    let pageTop = 0;
    for (const { page, height } of displayPages) {
      const top = transform.y + pageTop * transform.scale;
      const bottom = top + height * transform.scale;
      if (bottom > -viewHeight && top < 2 * viewHeight) pagesNearView.add(page.index);
      pageTop += height + PAGE_GAP;
    }
  }

  // The highway's faded far end recedes for a system standing over it whose labels reach down
  // into it, so they stay in sight; the labels of the systems under the highway are faint, so
  // they keep out of its notes' way. Measured after each render, as the view or the labels move.
  const highwayClear = useRef<number | null>(null);
  const faintSystems = useRef(new Map<HTMLElement, string>());
  useLayoutEffect(() => {
    if (!onHighwayClearChange) return;
    const boxes = stageBoxRef.current;
    let clearTo: number | null = null;
    // By page, the systems under the highway.
    const faint = new Map<HTMLElement, number[]>();
    if (noteHighwayVisible && systemReachBottom && boxes) {
      const { stage, viewer } = boxes;
      const highwayTop = viewer.top + viewer.height * NOTE_HIGHWAY_TOP_FRACTION;
      const keyboardHeight = Math.min(168, Math.max(116, window.innerHeight * 0.18));
      const highwayHeight = Math.max(1, viewer.bottom - keyboardHeight - highwayTop);
      let pageTop = 0;
      for (const { page, width, height } of displayPages) {
        const surface = page.surface;
        if (surface && pagesNearView.has(page.index)) {
          const unit = width / surface.width;
          const onScreen = (y: number) => stage.top + transform.y + (pageTop + y * unit) * transform.scale;
          const element = pageRefs.current.get(page.index);
          surface.systems.forEach((system, index) => {
            // A system whose staves stand within the highway's faint far end; one further down
            // is under the highway, its labels faint.
            if (onScreen(system.bottom) > highwayTop + highwayHeight * HIGHWAY_CLEARABLE_SHARE) {
              if (element) faint.set(element, [...(faint.get(element) ?? []), index]);
              return;
            }
            const reach = systemReachBottom(surface, index);
            if (reach === null) return;
            const bottom = onScreen(reach) + HIGHWAY_CLEAR_MARGIN;
            if (bottom > highwayTop) clearTo = Math.max(clearTo ?? bottom, bottom);
          });
        }
        pageTop += height + PAGE_GAP;
      }
      if (clearTo !== null) clearTo = Math.min(clearTo, highwayTop + highwayHeight * HIGHWAY_MOST_CLEARED);
    }
    // Each page's faint systems, set on it for its labels to read; the rest set back.
    for (const element of new Set([...faintSystems.current.keys(), ...faint.keys()])) {
      const systems = faint.get(element) ?? [];
      const signature = systems.join(",");
      const previous = faintSystems.current.get(element) ?? "";
      if (signature === previous) continue;
      for (const index of previous ? previous.split(",") : []) element.style.removeProperty(`--label-system-${index}`);
      for (const index of systems) element.style.setProperty(`--label-system-${index}`, String(FAINT_LABEL_OPACITY));
      if (signature) faintSystems.current.set(element, signature);
      else faintSystems.current.delete(element);
    }
    if (clearTo !== null && highwayClear.current !== null && Math.abs(clearTo - highwayClear.current) < 0.5) return;
    if (clearTo === highwayClear.current) return;
    highwayClear.current = clearTo;
    onHighwayClearChange(clearTo);
  });

  return (
    <div className="viewer">
      <div className="viewer-toolbar">
        <button
          type="button"
          className="viewport-action"
          aria-label="Fit width"
          title="Fit width"
          onClick={fitWidth}
        >
          <FitWidthIcon />
        </button>
        <button
          type="button"
          className="viewport-action"
          aria-label="Fit page"
          title="Fit page"
          onClick={fitPage}
        >
          <FitPageIcon />
        </button>
        <button
          type="button"
          className="viewport-action"
          aria-label="Reset zoom to 100%"
          title="Reset zoom to 100%"
          onClick={() => commitTransform(DEFAULT_VIEWPORT_TRANSFORM)}
        >
          <ResetZoomIcon />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => {
            const current = transformRef.current;
            commitTransform({ ...current, scale: clampScale(current.scale / 1.2) });
          }}
        >−</button>
        <span>{Math.round(transform.scale * 100)}%</span>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => {
            const current = transformRef.current;
            commitTransform({ ...current, scale: clampScale(current.scale * 1.2) });
          }}
        >+</button>
        <div className="toolbar-separator" aria-hidden="true" />
        <div
          className={`playback-controls${playbackHeld ? " held" : ""}`}
          role="group"
          aria-label="Playback controls"
          title={playbackHeld ? "Playback is paused while you edit fingers; it resumes when you leave the editor" : undefined}
        >
          {onPlaybackModeChange ? <div className="playback-mode-selector" role="group" aria-label="Playback type">
            <button
              type="button"
              className={playbackMode === "note-by-note" ? "selected" : ""}
              aria-pressed={playbackMode === "note-by-note"}
              title="Step through the notes yourself (N)"
              disabled={playbackLocked}
              onClick={() => onPlaybackModeChange?.("note-by-note")}
            >Note-by-note</button>
            <div className={`realtime-mode-control${realtimeAvailable ? "" : " unavailable"}`}>
              <button
                type="button"
                className={playbackMode === "realtime" ? "selected" : ""}
                aria-pressed={playbackMode === "realtime"}
                aria-describedby={!realtimeAvailable ? realtimeUnavailableTooltipId : undefined}
                title={realtimeAvailable ? "Use audio-clock playback (N)" : undefined}
                disabled={!realtimeAvailable || playbackLocked}
                onClick={() => onPlaybackModeChange?.("realtime")}
              >Realtime</button>
              {!realtimeAvailable ? (
                <div
                  id={realtimeUnavailableTooltipId}
                  className="realtime-unavailable-tooltip"
                  role="tooltip"
                >Realtime is not available until all pages are ready.</div>
              ) : null}
            </div>
          </div> : null}
          {onPracticeHandChange ? (
            <div
              className="playback-mode-selector practice-hand-selector"
              role="group"
              aria-label="Practice hand"
            >
              {PRACTICE_HAND_OPTIONS.map(({ hand, label, description, shortcut }) => (
                <button
                  key={hand}
                  type="button"
                  className={practiceHand === hand ? "selected" : ""}
                  aria-label={description}
                  aria-pressed={practiceHand === hand}
                  title={shortcut ? `${description} (${shortcut})` : description}
                  onClick={() => onPracticeHandChange(hand)}
                >{label}</button>
              ))}
            </div>
          ) : null}
          {onNoteHighwayToggle ? (
            <button
              type="button"
              className={`note-highway-toggle${noteHighwayEnabled ? " active" : ""}`}
              aria-label={noteHighwayEnabled ? "Hide 3D note highway" : "Show 3D note highway"}
              aria-pressed={noteHighwayEnabled}
              title={noteHighwayEnabled ? "Hide the 3D note highway" : "Show notes approaching the keyboard in 3D"}
              disabled={playbackLocked}
              onClick={onNoteHighwayToggle}
            >3D</button>
          ) : null}
          <button
            type="button"
            className="rewind-button"
            aria-label="Rewind"
            title={loopMode
              ? "Rewind to the start of the loop (Backspace)"
              : "Rewind to the start of the score (Backspace)"}
            disabled={!effectivelyActive || playbackLocked}
            onClick={() => onPlaybackCommand("rewind")}
          ><RewindIcon /></button>
          <button
            type="button"
            className={`playback-toggle${effectivelyActive ? " active" : ""}`}
            aria-label={primaryLabel}
            aria-pressed={effectivelyActive}
            title={`${primaryLabel} (Space)`}
            disabled={playbackLocked || (effectiveStatus === "inactive" && (
              playbackMode === "realtime" ? !realtimeAvailable : !playbackAvailable
            ))}
            onClick={() => onPlaybackCommand("togglePlayback")}
          >{primaryIcon}</button>
          {playbackMode === "realtime" && effectivelyActive ? (
            <button
              type="button"
              className="realtime-stop"
              aria-label="Stop playback"
              title="Stop playback (Escape)"
              onClick={() => onPlaybackCommand("stopPlayback")}
            ><StopIcon /></button>
          ) : null}
          {onLoopToggle ? (
            <div ref={loopControlRef} className="loop-control">
              <button
                type="button"
                className={`loop-toggle${loopMode ? " active" : ""}${loopMode && loopPlaying ? " looping" : ""}`}
                aria-label={loopMode ? "Turn loop mode off" : "Turn loop mode on"}
                aria-pressed={loopMode}
                title={loopMode
                  ? "Stop looping (L)"
                  : "Loop the bar being played; drag the handles to loop more (L)"}
                disabled={playbackLocked || (!effectivelyActive && !loopMode)}
                onClick={onLoopToggle}
              >
                <LoopIcon />
                <span className="loop-toggle-label">
                  {loopMode && loopPlaying ? `Pass ${loopPass}` : "Loop"}
                </span>
              </button>
              {onLoopRestartChange ? (
                <button
                  type="button"
                  className="loop-menu-button"
                  aria-label="Loop options"
                  aria-expanded={loopMenuOpen}
                  aria-haspopup="dialog"
                  title="Choose what happens at the loop's end"
                  disabled={playbackLocked}
                  onClick={() => setLoopMenuOpen((open) => !open)}
                >▾</button>
              ) : null}
              {loopMenuOpen && onLoopRestartChange ? (
                <div className="loop-popover" role="dialog" aria-label="At the loop's end">
                  {LOOP_RESTARTS.map((restart) => {
                    const unavailable = restart === "count-in" && !loopCountInAvailable;
                    return (
                      <label
                        key={restart}
                        className={`checkbox-row${unavailable ? " disabled" : ""}`}
                        title={unavailable ? LOOP_COUNT_IN_OFF_HINT : undefined}
                      >
                        <input
                          type="radio"
                          name="loop-restart"
                          value={restart}
                          checked={effectiveLoopRestart(loopRestart, loopCountInAvailable) === restart}
                          disabled={unavailable}
                          onChange={() => onLoopRestartChange(restart)}
                        />
                        {LOOP_RESTART_LABELS[restart]}
                      </label>
                    );
                  })}
                  {playbackMode === "realtime" ? null : (
                    <p className="loop-popover-note">Applies to Realtime playback.</p>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          <div ref={handSoundControlRef} className="hand-sound-control">
            <button
              type="button"
              className={`sound-toggle${playbackNoteSoundsEnabled ? " active" : ""}`}
              aria-label={playbackNoteSoundsEnabled ? "Mute note sounds" : "Play note sounds"}
              aria-pressed={playbackNoteSoundsEnabled}
              title={playbackNoteSoundsEnabled ? "Mute note sounds (M)" : "Play note sounds (M)"}
              disabled={!effectivelyActive || playbackLocked}
              onClick={() => onPlaybackCommand("toggleNoteSounds")}
            >{playbackNoteSoundsEnabled ? "🔊" : "🔇"}</button>
            {onPracticeHandChange ? (
              <button
                type="button"
                className="hand-sound-menu-button"
                aria-label="Hand sound options"
                aria-expanded={handSoundMenuOpen}
                aria-haspopup="dialog"
                title={practiceHand === "both"
                  ? "Choose LH or RH to set each hand's sound"
                  : "Choose which hands sound"}
                disabled={practiceHand === "both" || playbackLocked}
                onClick={() => setHandSoundMenuOpen((open) => !open)}
              >▾</button>
            ) : null}
            {handSoundMenuOpen && practiceHand !== "both" ? (
              <div className="hand-sound-popover" role="dialog" aria-label="Hand sound">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={practicedHandSoundEnabled}
                    onChange={(event) => onPracticedHandSoundChange?.(event.target.checked)}
                  />
                  Practiced hand ({practiceHand === "left" ? "LH" : "RH"})
                </label>
                <label
                  className={`checkbox-row${playbackMode === "realtime" ? "" : " disabled"}`}
                  title={playbackMode === "realtime"
                    ? undefined
                    : "Accompaniment is available in Realtime"}
                >
                  <input
                    type="checkbox"
                    checked={otherHandSoundEnabled}
                    disabled={playbackMode !== "realtime"}
                    onChange={(event) => onOtherHandSoundChange?.(event.target.checked)}
                  />
                  Other hand ({practiceHand === "left" ? "RH" : "LH"})
                </label>
                {playbackMode === "realtime" ? null : (
                  <p className="hand-sound-note">Accompaniment is available in Realtime.</p>
                )}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className={`listen-toggle${listenActive ? " active" : ""}`}
            aria-label={listenActive ? "Disable listen mode" : "Enable listen mode"}
            aria-pressed={listenActive}
            title={listenActive
              ? "Disable listen mode (I)"
              : playbackMode === "realtime"
                ? "Listen and show the notes you play (I)"
                : "Listen and advance when the chord is played (I)"}
            disabled={!playbackActive || playbackLocked}
            onClick={() => onPlaybackCommand("toggleListenMode")}
          >🎙</button>
          {playbackMode === "realtime" ? (
            <button
              type="button"
              className={`wait-toggle${realtimeWaitEnabled ? " active" : ""}${
                realtimeWaiting ? " waiting" : ""
              }`}
              aria-label={realtimeWaitEnabled ? "Stop waiting for notes" : "Wait for notes"}
              aria-pressed={realtimeWaitEnabled}
              title={realtimeWaitEnabled
                ? "Stop waiting for the notes you play (W)"
                : listenActive
                  ? "Wait at each note until you play it (W)"
                  : "Turn on listen mode to wait for the notes you play"}
              disabled={!listenActive || playbackLocked}
              onClick={() => onPlaybackCommand("toggleRealtimeWait")}
            >⏳</button>
          ) : null}
          <button
            type="button"
            className="audition-button"
            aria-label="Play current notes"
            title="Play the current note or chord (P)"
            disabled={!playbackLocked && (
              playbackMode !== "note-by-note" ||
              !playbackActive ||
              (playbackMoment?.pitches.length ?? 0) === 0
            )}
            onClick={() => onPlaybackCommand("playCurrentNotes")}
          >♬</button>
          <button
            type="button"
            aria-label="Backward one page"
            title="Backward one page (Up arrow)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("backwardPage")}
          >⇤</button>
          <button
            type="button"
            aria-label="Backward one bar"
            title="Backward one bar (Comma)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("backwardBar")}
          >←│</button>
          <button
            type="button"
            aria-label="Backward one note"
            title="Backward one note (Left arrow)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("backwardNote")}
          >←</button>
          <button
            type="button"
            aria-label="Forward one note"
            title="Forward one note (Right arrow)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("forwardNote")}
          >→</button>
          <button
            type="button"
            aria-label="Forward one bar"
            title="Forward one bar (Period)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("forwardBar")}
          >│→</button>
          <button
            type="button"
            aria-label="Forward one page"
            title="Forward one page (Down arrow)"
            disabled={!effectivelyActive && !playbackLocked}
            onClick={() => onPlaybackCommand("forwardPage")}
          >⇥</button>
          {playbackMode === "realtime" ? (
            <div ref={tempoControlRef} className="tempo-control">
              <button
                type="button"
                className="tempo-button"
                aria-label={`Tempo ${Math.round(tempoBpm)} BPM`}
                title="Tempo; Shift+Up and Shift+Down change it by 1%"
                aria-expanded={tempoPopoverOpen}
                disabled={playbackLocked}
                onClick={() => setTempoPopoverOpen((open) => !open)}
              >{Math.round(tempoBpm)} BPM</button>
              {tempoPopoverOpen && !playbackLocked ? (
                <div className="tempo-popover" role="dialog" aria-label="Realtime tempo">
                  <label>
                    Tempo
                    <span>
                      <input
                        type="number"
                        min={10}
                        max={300}
                        step={1}
                        aria-label="Tempo percentage"
                        value={tempoPercentageText}
                        onFocus={() => {
                          tempoInputFocused.current = true;
                        }}
                        onBlur={() => {
                          tempoInputFocused.current = false;
                          commitTempoInput();
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          event.currentTarget.blur();
                        }}
                        onChange={(event) => {
                          const value = event.target.value;
                          setTempoPercentageText(value);
                          const percentage = validTempoPercentage(value);
                          if (percentage !== null) onTempoMultiplierChange?.(percentage / 100);
                        }}
                      />%
                    </span>
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={300}
                    step={1}
                    aria-label="Tempo percentage slider"
                    value={tempoPercentage}
                    onChange={(event) => {
                      const percentage = Number(event.target.value);
                      setTempoPercentageText(String(percentage));
                      onTempoMultiplierChange?.(percentage / 100);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        {toolbarExtra}
        {listenStatus ? (
          <span
            className={`listen-status listen-status-${listenFeedback.lifecycle.state}`}
            role={listenFeedback.lifecycle.state === "error" ? "alert" : "status"}
            title={listenStatus}
          >{listenStatus}</span>
        ) : null}
      </div>
      <div
        ref={stageRef}
        className={`viewer-stage${isPointerPanning ? " is-pointer-panning" : ""}${loopDragging ? " is-loop-dragging" : ""}${framed ? " framed" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => hoverAt(null)}
      >
        <div
          className="document-content"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
          }}
        >
          {displayPages.map(({ page, width, height }, pagePosition) => (
            <div
              key={page.index}
              ref={(element) => {
                if (element) pageRefs.current.set(page.index, element);
                else pageRefs.current.delete(page.index);
              }}
              className={`document-page page-${page.status}`}
              style={{ width, height, marginBottom: pagePosition === displayPages.length - 1 ? 0 : PAGE_GAP }}
            >
              <span className="page-number">{page.index + 1}</span>
              {page.surface ? (
                <EngravedPage
                  surface={page.surface}
                  geometry={geometryByPage.get(page.index)}
                  selected={selectedGroup}
                  highlightAll={highlightAllNotes}
                  playbackActive={playbackActive}
                  playbackGroupIds={
                    realtimeGroupIdsByPage
                      ? realtimeGroupIdsByPage[page.index] ?? NO_REALTIME_GROUPS
                      : playbackGroupIdsForPage(playbackMoment, page.index)
                  }
                  noteKeys={noteHighlight?.pageIndex === page.index ? noteHighlight.keys : NO_NOTE_KEYS}
                  noteKind={noteHighlight?.kind ?? "selected"}
                  hoverKeys={hoverHighlight?.pageIndex === page.index ? hoverHighlight.keys : NO_NOTE_KEYS}
                  hoverKind={hoverHighlight?.kind ?? "selected"}
                  still={stillPages}
                  far={!pagesNearView.has(page.index)}
                />
              ) : page.imageUrl ? (
                <img src={page.imageUrl} alt={`Sheet music page ${page.index + 1}`} draggable={false} />
              ) : null}
              {loopView && scoreSystems.some((system) => system.pageIndex === page.index) ? (
                <div className={`loop-page${playbackHeld ? " held" : ""}`}>
                  <LoopPageTint
                    width={page.width}
                    height={page.height}
                    segments={loopView.segments.filter((segment) => segment.system.pageIndex === page.index)}
                    scale={transform.scale}
                    active={loopHover !== null || loopDrag !== null}
                  />
                  <LoopPageLayer
                    pageIndex={page.index}
                    width={page.width}
                    height={page.height}
                    systems={scoreSystems}
                    region={loopView.region}
                    segments={loopView.segments}
                    labelSegment={loopView.labelSegment}
                    scale={transform.scale}
                    measureCount={scoreMeasureCount}
                    dimOutside={loopDimOutside}
                    dragging={loopDrag?.handle ?? null}
                    hover={loopHover}
                    events={loopHandleEvents}
                  />
                </div>
              ) : null}
              <PageOverlay
                page={page}
                geometry={geometryByPage.get(page.index)}
                selected={selectedGroup}
                highlightAll={highlightAllNotes}
                playbackActive={playbackActive}
                playbackGroupIds={
                  realtimeGroupIdsByPage
                    ? realtimeGroupIdsByPage[page.index] ?? NO_REALTIME_GROUPS
                    : playbackGroupIdsForPage(playbackMoment, page.index)
                }
                realtimePlayhead={realtimePlayhead}
                realtimePlayheadEnabled={Boolean(getRealtimePlayhead)}
                showNoteLabels={!realtimeRunning}
                showOriginalNoteheadContours={showOriginalNoteheadContours}
                showDetectedNoteheadContours={showDetectedNoteheadContours}
                showRefinedNoteheadContours={showRefinedNoteheadContours}
                showRawStemContours={showRawStemContours}
                showDiagnosticVisualGroups={showDiagnosticVisualGroups}
                showUnsupportedRests={showUnsupportedRests}
                showValueMismatches={showValueMismatches}
              />
              {pagesNearView.has(page.index) ? renderPageExtra?.(page, transform.scale, width, reveal) : null}
              {page.status !== "complete" ? (
                <div className="page-placeholder">
                  {page.status === "failed" ? (
                    <div
                      className="page-placeholder-content failed"
                      role="alert"
                      style={{ transform: `scale(${1 / transform.scale})` }}
                    >
                        <strong>Page {page.index + 1} failed</strong>
                        <span>{page.error}</span>
                        <button
                          type="button"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => onRetryPage(page.index)}
                        >Retry page</button>
                    </div>
                  ) : (
                    <div
                      className="page-placeholder-content loading"
                      role="status"
                      style={{ transform: `scale(${1 / transform.scale})` }}
                    >
                      <span
                        className={page.status === "processing" ? "spinner" : "page-pending-dot"}
                        aria-hidden="true"
                      />
                      <span className="page-loading-copy">
                        <strong>
                          {page.status === "loading"
                            ? `Preparing page ${page.index + 1}`
                            : page.status === "processing"
                              ? `Recognizing page ${page.index + 1}`
                              : `Page ${page.index + 1} is queued`}
                        </strong>
                        <span>
                          {page.status === "loading"
                            ? "Loading the recognized score…"
                            : page.status === "processing"
                              ? "Reading notation and building MusicXML…"
                              : "Waiting for recognition to begin…"}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              ) : null}
              {page.cached && page.status === "complete" ? <span className="cache-badge">Cached</span> : null}
            </div>
          ))}
        </div>
      </div>
      {footer}
    </div>
  );
}

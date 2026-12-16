export interface User {
  id: number;
  name: string;
  username: string | null;
  email: string;
  emailVerified: boolean;
  isAdmin?: boolean;
  createdAt: string | null;
}

export interface UserSearchResult {
  id: number;
  name: string;
  username: string | null;
  emailVerified: boolean;
}

export interface PendingInvite {
  crewId: number;
  rundownId: number;
  rundownTitle: string;
  role: string;
  invitedBy: {
    id: number;
    name: string;
    username: string | null;
    email: string;
  };
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export type Role = 'owner' | 'manager' | 'crew' | 'viewer';

export interface Segment {
  id: number;
  rundownId: number;
  position: number;
  title: string;
  durationSec: number;
  category: string | null;
  pic: string | null;
  notes: string | null;
  avNotes: string | null;
  prompterText: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CrewMember {
  id: number;
  userId: number | null;
  email: string;
  role: string;
  status: string;
}

export interface Rundown {
  id: number;
  ownerId: number;
  title: string;
  scheduledStartAt: string | null;
  warningThresholdSec: number;
  autoNextEnabled: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  myRole?: Role;
  segmentCount?: number;
  totalDurationSec?: number;
  liveSessionId?: number | null;
  isLive?: boolean;
}

export interface RundownDetail extends Rundown {
  myRole: Role;
  isOwner: boolean;
  segments: Segment[];
  crew: CrewMember[];
}

export interface SessionSnapshot {
  id: number;
  sessionId: number;
  rundownId: number;
  status: 'running' | 'finished' | 'cancelled';
  currentSegmentIndex: number;
  currentSegmentStartedAt: string | null;
  startedAt: string;
  finishedAt: string | null;
  cancelledAt: string | null;
  isPaused: boolean;
  pausedAt: string | null;
  holdLimitMinutes: number | null;
  holdDeadlineAt: string | null;
  accumulatedPauseSec: number;
  totalPauseSec: number;
  warningThresholdSec: number;
  currentSegmentElapsedSec: number;
  remainingSec: number | null;
  segment: Segment | null;
  next: Segment | null;
  segments: Segment[];
  serverNow: string;
}

export interface OutputState {
  rundownId: number;
  phase: 'idle' | 'live' | 'hold' | 'warn';
  status: 'idle' | 'running' | 'finished' | 'cancelled';
  serverNow: string;
  isPaused: boolean;
  segment: { id: number; title: string; durationSec: number } | null;
  next: { id: number; title: string; durationSec: number } | null;
  currentSegmentIndex: number | null;
  currentSegmentStartedAt: string | null;
  remainingSec: number | null;
  holdElapsedSec: number;
  warningThresholdSec: number;
  session: SessionSnapshot | null;
  presentationMode?: PresentationMode;
  displayMode?: MonitorDisplayMode;
  pipPosition?: PipPosition;
  overlayPrompter?: boolean;
  overlayProdNotes?: boolean;
  overlayTechNotes?: boolean;
  presentationLive?: PresentationDto | null;
}

export type MonitorDisplayMode =
  | PresentationMode
  | 'prompter'
  | 'prod_notes'
  | 'tech_notes';

export interface ResolumeMarker {
  id: number;
  rundownId: number;
  name: string;
  triggerType: string;
  timecodeSec: number | null;
  segmentId: number | null;
  segmentTitle?: string | null;
  layer: number;
  clip: number;
  value: number;
  oscAddress: string | null;
  enabled: boolean;
  createdBy: number;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Composition-level Resolume state mirrored from the desktop engine. */
export interface ResolumeStateInfo {
  blackout: boolean | null;
  masterMute: boolean | null;
  desiredBlackout: boolean | null;
  desiredMasterMute: boolean | null;
  pending: boolean;
  updatedAt: string | null;
  desktopSeenAt: string | null;
}

export type PresentationMode = 'rundown' | 'presentation' | 'pip';
export type PipPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface PresentationDto {
  id: number;
  rundownId: number;
  title: string;
  sourceType: string;
  slideCount: number;
  currentSlideIndex: number;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  createdBy: number;
}

export interface PresentationCurrent {
  presentation: PresentationDto | null;
  frameSeq: number;
  hasFrame: boolean;
  frameSlideIndex: number | null;
}

export interface OutputToken {
  id: number;
  rundownId: number;
  name: string | null;
  token?: string;
  urlPath?: string;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
  presentationMode?: PresentationMode;
  displayMode?: MonitorDisplayMode;
  pipPosition?: PipPosition;
  overlayPrompter?: boolean;
  overlayProdNotes?: boolean;
  overlayTechNotes?: boolean;
  createdAt: string | null;
}

export interface Plan {
  id: number | null;
  code: string;
  name: string;
  description: string | null;
  priceIdr: number;
  periodDays: number;
  currency: string;
  isActive: boolean;
  maxRundowns: number | null;
  maxCrewPerRundown: number | null;
  maxOutputsPerRundown: number | null;
  maxHoldMinutes: number | null;
  sortOrder: number;
}

export interface PaymentTransaction {
  transactionId: number;
  orderId: string;
  planCode: string;
  amountIdr: number;
  currency: string;
  status: string;
  paymentType: string | null;
  discountCode: string | null;
  discountAmountIdr: number;
  vaNumber: string | null;
  vaBank: string | null;
  billKey: string | null;
  billerCode: string | null;
  paymentCode: string | null;
  deeplink: string | null;
  qrString: string | null;
  paidAt: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface DiscountQuote {
  code: string;
  originalAmountIdr: number;
  discountAmountIdr: number;
  finalAmountIdr: number;
}

export interface BannerInfo {
  id: string;
  title: string;
  message: string;
  url: string | null;
  severity: string;
  position?: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  sortOrder: number;
  updatedAt?: string | null;
}

export interface BroadcastInfo {
  id: string;
  title: string;
  message: string;
  audience: string;
  planCode: string | null;
  level: string;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
}

export interface LandingSettings {
  id: string | null;
  heroTitle: string;
  heroSubtitle: string;
  ctaPrimaryText: string;
  ctaPrimaryUrl: string;
  ctaSecondaryText: string;
  ctaSecondaryUrl: string;
  features: Array<{ title: string; text: string }>;
  pricingHeading: string;
  pricingSubtext: string;
  footerText: string;
  themeAccent: string;
  updatedAt: string | null;
}

export interface SubscriptionMe {
  plan: Plan;
  isPaidActive: boolean;
  subscription: {
    id: number;
    planCode: string;
    status: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelledAt: string | null;
    cancelAtPeriodEnd?: boolean;
  } | null;
  limits: {
    maxRundowns: number | null;
    maxCrewPerRundown: number | null;
    maxOutputsPerRundown: number | null;
  };
  usage: { rundowns: number };
}

export interface ReportSegmentRow {
  segmentId: number;
  title: string;
  position: number;
  scheduledSec: number;
  actualSec: number | null;
  pauseSec: number;
  driftSec: number | null;
  attempts: number;
  startedAt: string | null;
  endedAt: string | null;
}

export interface Report {
  rundownId: number;
  title: string;
  sessionId: number | null;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  totals: {
    scheduledSec: number;
    actualSec: number | null;
    pauseSec: number;
    driftSec: number | null;
  };
  segments: ReportSegmentRow[];
}

export interface ApiErrorBody {
  error: string;
  code: string;
  details?: unknown;
  params?: Record<string, unknown>;
}

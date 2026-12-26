export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface MeResponse {
  user: AuthUser;
}

export interface ErrorResponse {
  error: string;
}

export interface HealthResponse {
  status: 'ok';
}

export type MatchStatus = 'live' | 'innings_break' | 'completed';

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export interface Scorecard {
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  oversPerInnings: number;
  cycleId: number;
  currentInnings: 1 | 2;
  currentOver: number;
  lastSeq: number;
  scorecard: Scorecard;
}

export interface MatchesResponse {
  matches: MatchSummary[];
}

export interface BallScoreAfter {
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
}

export interface Ball {
  seq: number;
  matchId: string;
  cycleId: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  batter: string;
  bowler: string;
  runs: number;
  extraRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  commentary: string;
  scoreAfter: BallScoreAfter;
  createdAt: string;
}

export interface BallsResponse {
  balls: Ball[];
}

export interface SimulateBallRequest {
  runs?: number;
  extraType?: ExtraType | null;
  isWicket?: boolean;
}

export interface SimulateBallResponse {
  ball: Ball;
}

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface Prediction {
  id: string;
  matchId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  status: 'pending' | 'scored';
}

export interface CreatePredictionRequest {
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface CreatePredictionResponse {
  prediction: Prediction;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctPredictions: number;
  totalPredictions: number;
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessage {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface ChatMessagesResponse {
  messages: ChatMessage[];
}

export interface CreateChatMessageRequest {
  text: string;
}

export interface CreateChatMessageResponse {
  message: ChatMessage;
}

export interface AskRequest {
  question: string;
}

export interface AskResponse {
  answer: string;
}

export interface WsBallEvent {
  type: 'ball';
  seq: number;
  ball: Ball;
  scorecard: Scorecard;
}

export interface WsCommentaryEvent {
  type: 'commentary';
  seq: number;
  commentary: string;
}

export interface WsChatEvent {
  type: 'chat';
  message: ChatMessage;
}

export interface WsLeaderboardEvent {
  type: 'leaderboard';
  leaderboard: LeaderboardEntry[];
}

export interface InningsSummary {
  matchId: string;
  cycleId: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  createdAt: string;
}

export interface InningsSummariesResponse {
  summaries: InningsSummary[];
}

export interface WsInningsSummaryEvent {
  type: 'innings_summary';
  innings: 1 | 2;
  cycleId?: number;
  summary: string;
  highlights: string[];
  createdAt?: string;
}

export type WsServerEvent =
  | WsBallEvent
  | WsCommentaryEvent
  | WsChatEvent
  | WsLeaderboardEvent
  | WsInningsSummaryEvent;

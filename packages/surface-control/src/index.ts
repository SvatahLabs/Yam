export {
  OPERATIONS,
  SURFACE_TOOL_NAMES,
  SURFACE_CLI_SUBCOMMANDS,
  ERROR_CODES,
  CLI_EXIT_CODES,
  operationByName,
  operationByCliSubcommand,
  operationByMcpTool,
  operationByServicePath,
  resultEnvelopeSchema,
  targetsInputSchema,
  targetsOutputSchema,
  connectInputSchema,
  connectOutputSchema,
  snapshotInputSchema,
  snapshotOutputSchema,
  actInputSchema,
  actOutputSchema,
  readInputSchema,
  readOutputSchema,
  checkInputSchema,
  checkOutputSchema,
  closeInputSchema,
  closeOutputSchema,
  sessionsInputSchema,
  sessionsOutputSchema,
  capabilitiesInputSchema,
  capabilitiesOutputSchema,
  describeInputSchema,
  describeOutputSchema,
  screenshotInputSchema,
  screenshotOutputSchema,
  catalogueFingerprint,
  type OperationDescriptor,
  type CliFlag,
  type ResultEnvelope,
  type ErrorCode,
  // The permission catalogue and the access operations (PA-03, CA-F02).
  PERMISSIONS,
  PERMISSION_NAMES,
  permissionByName,
  permissionSchema,
  WILDCARD_APPLICATION_SENTENCE,
  HARD_EXCLUSIONS,
  SENSITIVE_APPLICATIONS,
  OS_RESERVED_CHORDS,
  principalSchema,
  grantSchema,
  accessRequestSchema,
  errorNextSchema,
  NEXT_KINDS,
  PERMISSION_REFUSAL_KINDS,
  ACCESS_OPERATIONS,
  accessOperationByName,
  DECIDED_ELSEWHERE,
  type Permission,
  type PermissionDescriptor,
  type Principal,
  type Grant,
  type AccessRequest,
  type ErrorNext,
  type NextKind,
  type AccessOperationDescriptor,
  type AccessCaller,
  type DecidedElsewhere,
} from "@svatah/yam-contract";

export {
  makeRequestId,
  successEnvelope,
  failedEnvelope,
  refusedEnvelope,
} from "./envelope.js";

export {
  createSessionStore,
  targetIdFor,
  type SessionStore,
  type SessionEntry,
  type SessionStatus,
  type SessionMode,
} from "./sessions.js";

export {
  brokerStateDir,
  generateToken,
  writeBrokerDescriptor,
  readBrokerDescriptor,
  removeBrokerDescriptor,
  discoverBroker,
  isProcessAlive,
  acquireStartLock,
  startLockHeld,
  type BrokerDescriptor,
  type StartLock,
} from "./broker.js";
export {
  APP_OWNER_FILE,
  appOwnerPath,
  bundlePathOf,
  INSTALLED_YAM_APP,
  installedYamApp,
  readAppOwner,
  writeAppOwner,
  type AppOwner,
} from "./app-owner.js";

export {
  probeAdapter,
  forgetProbes,
  DRIVEN_RANGES,
  type AdapterProbe,
} from "./probes.js";

export {
  createAdapterFactory,
  type AdapterFactoryFn,
  type ConnectOptions,
} from "./adapter-factory.js";

export {
  discoverTargets,
  discoverAdapters,
  probeAdapters,
  checkAdapterReadiness,
  type DiscoveredTarget,
  type AdapterReadiness,
} from "./discovery.js";

export {
  createReferenceStore,
  type ReferenceStore,
  type SnapshotRecord,
  type RefScope,
} from "./references.js";

export {
  createCoordinationStore,
  hashInput,
  type CoordinationStore,
  type Lease,
  type IdempotencyRecord,
  type OperationRecord,
  type OperationOutcome,
  type Control,
} from "./coordination.js";

export {
  createPromotionStore,
  type PromotionStore,
  type PromotionStep,
} from "./promotion.js";

export {
  createEventStore,
  type EventStore,
  type SessionEvent,
  type EventKind,
} from "./events.js";

export {
  createRedactionPolicy,
  addSecretPattern,
  addSecretLiteral,
  redactString,
  redactObject,
  hasSecret,
  forgetSecrets,
  withholdFieldValues,
  withholdSecrets,
  type RedactionPolicy,
} from "./redaction.js";

export {
  generateOpenApiDocument,
  generateOpenApiPaths,
  generateTypeScriptClient,
  generatePythonClient,
  generateJavaClient,
} from "./codegen.js";

export {
  dispatchTargets,
  dispatchConnect,
  dispatchSnapshot,
  dispatchAct,
  dispatchRead,
  dispatchCheck,
  dispatchClose,
  dispatchSessions,
  dispatchCapabilities,
  dispatchDescribe,
  dispatchControl,
  DEFAULT_HOLDER,
  dispatchEvents,
  dispatchRequest,
  dispatchScreenshot,
  dispatchInput,
  DISPLAY_ADAPTER,
  ACCESS_CHANGED_WHILE_WAITING,
  type DecidedAgain,
  type DispatchContext,
  type HandsWait,
} from "./dispatcher.js";

/**
 * What each action needs (T15, SF-09, SF-11).
 *
 * The catalogue validates an action's arguments; this says which arguments it
 * takes, so a client can draw a form without knowing anything the catalogue
 * does not.
 */
export {
  ACTION_FORMS,
  CAPABILITIES,
  actionFormFor,
  offeredActions,
  defaultActionForRole,
  type ActionForm,
  type ActionField,
  type ActionFieldType,
} from "@svatah/yam-schema";

/**
 * The broker: the process that owns the sessions (SF-05).
 *
 * A CLI invocation ends; a browser stays open. The store therefore lives in a
 * process of its own, and every command talks to it.
 */
export {
  startBroker,
  callBroker,
  accessBroker,
  openAccessEvents,
  helloBroker,
  goodbyeBroker,
  decideBroker,
  CONNECTION_HEADER,
  type BrokerAddress,
  brokerAlive,
  brokerHealth,
  brokerBuild,
  brokerState,
  type BrokerState,
  type BrokerOperation,
  type BrokerOptions,
  ownMcpServer,
  pairedConfiguration,
  type OsPermissionRow,
  SETUP_BEFORE_HANDOVER,
  setupUnfinished,
  type RunningBroker,
} from "./server.js";

export { writeClient, removeClient, readClients, CLIENT_STALE_MS } from "./clients.js";
export type { AgentClient } from "./clients.js";
export {
  createScreenshotStore,
  defaultScreenshotStore,
  SCREENSHOT_KEEP_MS,
  type ScreenshotStore,
  type ScreenshotStoreOptions,
} from "./screenshots.js";
/** Who is asking: proven, attributed, or neither (PA-02, CA-F03). */
export {
  Principals,
  configurationOf,
  cleanName,
  PRINCIPAL_VARIABLE,
  AGENT_SUFFIX,
  AGENT_KEY_VARIABLE,
  AGENT_KEY_HEADER,
  type Connection,
  type HelloDeclaration,
  type PrincipalsOptions,
} from "./principals.js";
export {
  ancestry,
  linuxProcessTable,
  darwinProcessTable,
  windowsProcessTable,
  unverifiedProcessTable,
  processTableFor,
  stopProcessHelpers,
  darwinFacts,
  darwinToolRaw,
  parseStat,
  darwinProcessTableFor,
  parseNetstat,
  parseWindowsProcesses,
  windowsChain,
  windowsOwns,
  DARWIN_FACTS_HELPER,
  type DarwinRaw,
  type DarwinToolOutput,
  type NetstatRow,
  type WindowsRaw,
  type ProcessFacts,
  type ProcessTable,
  type ProgramFacts,
} from "./process-table.js";
export { isYamAppExecutable, looksLikeYamApp, checkoutOf, YAM_BINARY } from "./yam-app.js";
export { gate, type GateResult } from "./gate.js";
/** The decision point, and today's rules behind it (PA-01, PA-04, CA-F04). */
export {
  launchRefusal,
  urlRefusal,
  urlsIn,
  isLoopback,
  programAllowed,
  programsStarted,
  type LaunchPolicy,
} from "./launch-rules.js";
export { decide, scopeCovers, normalizeScope, launchGrants, launchPolicyRefusal, capPolicy, knownGrants, switchedOff, KNOWN_DENIED, KNOWN_ALLOWED, exeNamesNoProgram, rulesStoppingNothing, programPlaces, type Check, type Decision, type DecisionContext, type ProgramPlaces, type RuleStoppingNothing } from "./decide.js";
/** What a person keeps ahead of time on Access (D12): the known programs. */
export { knownFor, codeSigner, realPathOf, type KnownSubject, type SignerOf } from "./known-programs.js";
export {
  EXCLUDED_WINDOW,
  NOTIFICATION_HAS_THE_KEYBOARD,
  NOTIFICATION_OVER_THE_POINT,
  YamIdentity,
  applicationCheck,
  batchAsks,
  batchChecks,
  batchPreview,
  KEYBOARD_BACK_MS,
  keysFromFocus,
  type GivesKeyboard,
  type KeyboardGiven,
  type KeyboardPlan,
  displayTarget,
  guardFor,
  judgeApplications,
  notificationsInTheWay,
  type GuardContext,
  type JudgedApplication,
  type NotificationInTheWay,
} from "./display-access.js";
export { admit, reachesTheDisplay, isDisplaySession, displayIdOf, checksFor, decideFor, excludedSession, isYamProcess, refusedEnvironment, grantsFor, controlsFor, ownerOf, sessionUse, visibleTo, Shares, decideAsking, decideCheck, previewOf, requestPreviewOf, stoppedRefusal, STOPPED_MESSAGE, auditPrincipal, RAISING_ACCESS, raisesAccess, inertRefusal, terminalInertRefusal, terminalInertSentence, type AccessPointContext, type Admission, type BatchAudit, type Controls, type ViewRefused } from "./access-point.js";
// The person's sentence beside an agent's, of a person's call refused to anyone else (W5-1134): for Yam's own surfaces to show.
export { PERSON_ONLY_FOR_PERSON } from "./access-point.js";
/** Asking (PA-07, CA-F06). */
export {
  AccessRequests,
  parseUntil,
  batchOf,
  ASK_WAIT_MS,
  REQUEST_LIFETIME_MS,
  PENDING_PER_CONFIGURATION,
  NEW_PER_MINUTE,
  NEW_PER_CONFIGURATION_PER_MINUTE,
  USE_APPLICATION,
  WITHDRAWN_BY_STOP,
  HARNESS_WAIT_MS,
  harnessWaitMs,
  type Asker,
  type AskerView,
  type HarnessAnswer,
  type AskInput,
  type Until,
} from "./requests.js";
/** One broker you can see (PA-21, CA-F11). */
export { registerBroker, registeredBrokers, registryDir, testRegistryDir, canonicalStateDir, brokerEnvironment, WINDOWS_SYSTEM_VARIABLES, type RegisteredBroker } from "./registry.js";
/** The audit (PA-13, CA-F08). */
export { AuditLog, auditArgs, hashOf, GENESIS, AUDIT_RETENTION_DAYS, AUDIT_MAX_BYTES, type AuditEntry, type AuditInput, type VerifyProblem } from "./audit.js";
export { isPrintableKey } from "./redaction.js";
/** Stop (PA-08, CA-F07). */
export {
  readStop,
  writeStop,
  writeResume,
  isStopped,
  signalHelpers,
  registerHelper,
  processStart,
  stopPath,
  helpersDir,
  NOT_STOPPED,
  STOP_SCHEMA_VERSION,
  type StopState,
  type HelperRecord,
} from "./stop.js";
export { PersonViews, ACCESS_EVENT_KINDS, VIEW_HEARTBEAT_MS, VIEW_REFUSED_HOLD_MS, type AccessEventKind, type PersonView } from "./views.js";
export {
  readPolicy,
  writePolicy,
  policyPath,
  POLICY_SCHEMA_VERSION,
  policySettingsSchema,
  pairAgent,
  pairedByCredential,
  renamePaired,
  forgetPaired,
  setLiveView,
  setSwitch,
  setKnown,
  forgetKnown,
  switchesSchema,
  pairedAgentSchema,
  type Switches,
  type PairedAgent,
  type PolicyRead,
  type PolicySettings,
} from "./policy.js";
export { remoteLoginCheck, remoteLoginOf, isRemoteLoginReason, REMOTE_LOGIN_INSTEAD, UNREAD_OPENER } from "./remote-login.js";
export { notATerminalInstead } from "./windows-console.js";
export { captureHelperPath, checkedClip, helperSource, type Capture, type CaptureEnded, type CaptureFrame, type CaptureOutcome, type CaptureRequest, type CaptureSource } from "./capture-source.js";
export { LiveClips, clipShape } from "./live-view.js";
export { LiveGrants, liveCountsPath, type ClipOfGrant, type CountedGrant } from "./live-grants.js";
export { LiveMarks, MARK_LEAD_MS, MARK_WAIT_MS, type MarkReport, type MarkWindow } from "./live-mark.js";

import type { FactoryConfig } from '../config.ts';
import type { BeadsIssue } from '../types.ts';
import { type ChangedFile } from '../worktree.ts';
import { type TestFinding } from '../test-guard.ts';
/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export declare function guardReasons(changed: ChangedFile[], guardedPaths: string[], claims: string[], findings?: TestFinding[]): string[];
/** The changed files that match a hard guard: they hold for a person even under autoApprove. */
export declare function hardGuardHits(changed: ChangedFile[], hardGuardedPaths: string[]): string[];
/** The hold reason for hard-guard hits, or '' when there are none. */
export declare function hardGuardReason(hits: string[]): string;
/**
 * Test-weakening findings in the child's diff: fewer assertions, added skips, lowered coverage thresholds, and snapshots
 * rewritten with no source change. Only the test, snapshot, and coverage-config files are diffed.
 */
export declare function weakeningFindings(cwd: string, base: string, head: string, changed: ChangedFile[]): TestFinding[];
export declare const DOC_FILE: RegExp;
/**
 * Why a child's committed change still needs an independent review under `review: "risky"`. Empty means it may land
 * once `integrate` passes. Anything this cannot read counts as a reason.
 */
export declare function reviewReasons(cwd: string, base: string, head: string, changed: ChangedFile[], issue: BeadsIssue, config: Pick<FactoryConfig, 'guardedPaths' | 'hardGuardedPaths' | 'qualification'>, claims: string[]): string[];

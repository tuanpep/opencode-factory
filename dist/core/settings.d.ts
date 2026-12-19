import { type FactoryConfig } from './config.ts';
export interface SettingsSource {
    /** The config path at HEAD, or `factory.json` when none is committed yet. */
    path: string;
    /** The committed text, or undefined when none is committed. */
    text: string | undefined;
    /** The committed JSON object (an empty object when none). */
    raw: Record<string, unknown>;
    /** The effective settings, defaults filled in, or undefined when the committed file does not parse. */
    config: FactoryConfig | undefined;
    /** Why the committed file does not parse. */
    problem: string | undefined;
    /** The blob id at HEAD (`none` when absent). A save names it, so a commit made since the page loaded is not overwritten. */
    base: string;
    /** The branch HEAD is on, or undefined when detached. */
    branch: string | undefined;
}
export declare const NO_BASE = "none";
export declare function readSettings(directory: string): SettingsSource;
/** Reads the form's fields into a config object. Keys the form does not know are kept from `raw`; a blank field drops its key, so the default applies. */
export declare function settingsFromForm(form: URLSearchParams, raw: Record<string, unknown>): Record<string, unknown>;
export interface SaveSettingsOptions {
    /** The blob id the page was showing; the save is refused when HEAD's copy has changed since. */
    base: string;
    /** Who saved, for the commit message. */
    by?: string;
}
export interface SaveSettingsResult {
    path: string;
    commit: string;
    changed: boolean;
}
/**
 * Validates `text` as a Factory config, writes it to the committed config path, and commits only that path.
 * Refuses when the file has uncommitted edits, when HEAD's copy changed since `base`, when HEAD is detached, or
 * inside a run. A failed commit puts the previous file back.
 */
export declare function saveSettings(directory: string, text: string, { base, by }: SaveSettingsOptions): SaveSettingsResult;

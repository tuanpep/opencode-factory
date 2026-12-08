// The parts of the OpenCode V2 plugin host this package uses. The host passes one context to `setup`;
// these types describe only what the adapters call, so a test can pass a small fake.
/** True when the command prompt carries anything besides plain text. */
export function hasAttachments(prompt) {
    return Boolean(prompt.files?.length || prompt.agents?.length || prompt.skills?.length);
}

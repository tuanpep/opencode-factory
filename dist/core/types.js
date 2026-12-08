// Shared shapes for the Factory board, its state files, and Beads.
/** True for a plain JSON object: not null, not an array. */
export function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
/** The message of a caught value, whatever was thrown. */
export function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
/** The `code` of a Node system error, if any. */
export function errorCode(error) {
    return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

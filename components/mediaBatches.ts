// Shared by the server pages and the client grid, so it lives outside the
// 'use client' modules: a server component that imports a value from one gets
// a client reference, not the value.

/** Photos per URL request, and per step of the grid. */
export const BatchSize = 24

/**
 * Photos an album page carries in its HTML: the two batches the grid shows
 * first. The rest come from the album's JSON file (photoListUrl).
 */
export const InitialMedias = 2 * BatchSize

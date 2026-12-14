'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Media, mergeMediaAssets, proxyAssetsUrl } from '../libs/apple/media'
import { isGooglePhotosToken } from '../libs/google/token'
import { BatchSize } from './mediaBatches'

// iCloud links expire. A batch may ask for fresh links again this long after
// it last did, so a tab left open for days still recovers, and a link that
// keeps failing doesn't refetch forever.
const RefreshAgainAfter = 10 * 60 * 1000

// The whole album arriving after its first photos: the same photos in the
// same places, then more. The first photos are whole batches (InitialMedias),
// so every batch loaded so far stays as it is.
const extendsList = (previous: Media[], next: Media[]) =>
  next.length >= previous.length &&
  previous.every((media, index) => next[index]?.guid === media.guid)

/**
 * Fetches the signed iCloud URLs for an album's medias in batches of
 * `BatchSize`, by position in `medias`. The grid and the viewer share one
 * instance, so a batch either of them loads fills both.
 *
 * URLs are written onto the medias' derivatives (`mergeMediaAssets`), and
 * `version` changes whenever a batch lands so components re-render.
 */
export const useMediaAssets = (
  partition: number,
  token: string,
  medias: Media[]
) => {
  const [version, setVersion] = useState(0)
  const loaded = useRef(new Set<number>())
  const inflight = useRef(new Set<number>())
  // When each batch last asked for fresh URLs after an image failed
  const refreshed = useRef(new Map<number, number>())
  const session = useRef(0)

  // Start over for a different album. The whole list arriving after the first
  // photos keeps the batches loaded or on their way, so their replies still
  // land. The inputs are compared, so an effect that only re-runs (React's dev
  // double mount) doesn't drop a request
  const inputs = useRef({ partition, token, medias })
  useEffect(() => {
    const previous = inputs.current
    inputs.current = { partition, token, medias }
    if (
      previous.partition === partition &&
      previous.token === token &&
      extendsList(previous.medias, medias)
    ) {
      return
    }
    session.current += 1
    loaded.current = new Set()
    inflight.current = new Set()
    refreshed.current = new Map()
    setVersion((value) => value + 1)
  }, [partition, token, medias])

  const loadBatch = useCallback(
    async (batch: number) => {
      if (batch < 0 || batch * BatchSize >= medias.length) return
      if (loaded.current.has(batch) || inflight.current.has(batch)) return
      // Google Photos URLs come with the list and don't expire: nothing to
      // fetch. iCloud medias always ask, even when they hold a URL, since
      // that URL may have expired
      if (isGooglePhotosToken(token)) {
        loaded.current.add(batch)
        setVersion((value) => value + 1)
        return
      }
      inflight.current.add(batch)
      const current = session.current
      const slice = medias.slice(batch * BatchSize, (batch + 1) * BatchSize)
      try {
        const assets = await proxyAssetsUrl(partition, token, slice)
        if (current !== session.current) return
        if (assets) {
          mergeMediaAssets(slice, assets)
          loaded.current.add(batch)
          setVersion((value) => value + 1)
        }
      } catch (error) {
        console.error(error)
      } finally {
        if (current === session.current) inflight.current.delete(batch)
      }
    },
    [partition, token, medias]
  )

  /** Make sure the medias at these positions have URLs. */
  const ensure = useCallback(
    (indices: number[]) => {
      const batches = new Set(
        indices
          .filter((index) => index >= 0 && index < medias.length)
          .map((index) => Math.floor(index / BatchSize))
      )
      for (const batch of batches) loadBatch(batch)
    },
    [medias, loadBatch]
  )

  /**
   * An image at this position failed to load: its signed URL has probably
   * expired, so fetch its batch again, at most once per RefreshAgainAfter.
   */
  const refresh = useCallback(
    (index: number) => {
      const batch = Math.floor(index / BatchSize)
      if (inflight.current.has(batch)) return
      const last = refreshed.current.get(batch)
      if (last !== undefined && Date.now() - last < RefreshAgainAfter) return
      refreshed.current.set(batch, Date.now())
      loaded.current.delete(batch)
      loadBatch(batch)
    },
    [loadBatch]
  )

  /** Whether the URLs for the media at this position have arrived. */
  const isLoaded = useCallback(
    (index: number) => loaded.current.has(Math.floor(index / BatchSize)),
    []
  )

  return { version, ensure, refresh, isLoaded }
}

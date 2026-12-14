'use client'

import cn from 'classnames'
import { VideoIcon } from 'lucide-react'
import React, { FC, useCallback, useEffect, useRef, useState } from 'react'
import { Media, getDescription } from '../libs/apple/media'
import {
  TileSizes,
  WideTileSizes,
  thumbnailSrcSet
} from '../libs/google/sizes'

import { MediaImage, getThumbnailUrl } from './MediaImage'
import MediaViewer from './MediaViewer'
import { BatchSize } from './mediaBatches'
import { useMediaAssets } from './useMediaAssets'

// Tiles from the end of the grid that start the next batch when they scroll
// into view
const LoadAheadTiles = 10

interface Props {
  className?: string
  partition: number
  token: string
  // The album's first photos (InitialMedias), carried in the page
  medias: Media[]
  // Photos in the whole album
  total: number
  // The whole album as JSON (photoListUrl), fetched once the grid or the
  // viewer needs more than the first photos
  listUrl: string
}

const getLabel = (media: Media, index: number) => {
  const caption = getDescription(media)
  if (caption) return `Open ${caption}`
  return `Open ${media.type === 'video' ? 'video' : 'photo'} ${index + 1}`
}

const Medias: FC<Props> = ({
  partition,
  token,
  medias: firstMedias,
  total,
  listUrl,
  className
}) => {
  const [medias, setMedias] = useState(firstMedias)
  const [complete, setComplete] = useState(firstMedias.length >= total)
  const [listFailed, setListFailed] = useState(false)
  const listRequest = useRef(false)

  // Fetches the whole album once. The photos already in the grid keep their
  // places and objects, so their URLs, loaded or on the way, stay with them.
  const loadAll = useCallback(() => {
    if (complete || listRequest.current) return
    listRequest.current = true
    setListFailed(false)
    fetch(listUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`${listUrl}: ${response.status}`)
        return response.json()
      })
      .then((all: Media[]) => {
        if (!Array.isArray(all)) throw new Error(`${listUrl}: not a list`)
        setMedias((current) => {
          const known = new Set(current.map((media) => media.guid))
          return [...current, ...all.filter((media) => !known.has(media.guid))]
        })
        setComplete(true)
      })
      .catch((error) => {
        console.error(error)
        // The retry row, or the next scroll to the end, asks again
        listRequest.current = false
        setListFailed(true)
      })
  }, [complete, listUrl])

  const { version, ensure, refresh, isLoaded } = useMediaAssets(
    partition,
    token,
    medias
  )
  // Batches the grid shows: the newest one appears as shimmering tiles while
  // its URLs load
  const [batches, setBatches] = useState(2)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const sentinel = useRef<HTMLButtonElement>(null)

  const shownCount = Math.min(medias.length, batches * BatchSize)

  useEffect(() => {
    ensure(Array.from({ length: shownCount }, (_, index) => index))
  }, [ensure, shownCount])

  useEffect(() => {
    const target = sentinel.current
    if (!target) return
    const observer = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return
      // Also retries a batch that failed, each time the sentinel comes back
      ensure(Array.from({ length: shownCount }, (_, index) => index))
      // Add the next batch only once the last one has its URLs, so a failing
      // API doesn't fill the page with shimmering tiles
      if (!isLoaded(shownCount - 1)) return
      if (shownCount < medias.length) {
        setBatches((value) => value + 1)
      } else {
        loadAll()
      }
    })
    observer.observe(target)
    return () => observer.disconnect()
    // version: re-observe once a batch lands, so a still-visible sentinel
    // carries on loading
  }, [ensure, isLoaded, loadAll, shownCount, medias.length, version])

  if (!medias.length) return null

  const sentinelIndex = Math.max(0, shownCount - LoadAheadTiles)

  return (
    <div
      className={cn('ride-medias', className)}
      // Read by scripts/check-photo-lists.mjs: the page and its list agree
      data-photos={total}
      data-photo-list={listUrl}
    >
      {medias.slice(0, shownCount).map((media, index) => (
        <button
          key={media.guid}
          type="button"
          aria-label={getLabel(media, index)}
          className={cn('ride-medias-image', {
            'ride-medias-super-square': index % 13 === 0
          })}
          onClick={() => {
            setSelectedIndex(index)
            // The viewer counts, wraps around and shows thumbnails of the
            // whole album
            loadAll()
          }}
          ref={index === sentinelIndex ? sentinel : undefined}
        >
          <MediaImage
            src={getThumbnailUrl(media)}
            srcSet={thumbnailSrcSet(
              getThumbnailUrl(media),
              media.width,
              media.height
            )}
            sizes={index % 13 === 0 ? WideTileSizes : TileSizes}
            alt=""
            className="ride-medias-tile"
            onError={() => refresh(index)}
          />
          {media.type === 'video' && (
            <span className="ride-medias-badge" aria-hidden="true">
              <VideoIcon />
            </span>
          )}
        </button>
      ))}
      {listFailed && (
        <div className="ride-medias-retry" role="status">
          <span>The rest of this album didn’t load.</span>
          <button
            type="button"
            className="ride-medias-retry-button"
            onClick={loadAll}
          >
            Try again
          </button>
        </div>
      )}
      {selectedIndex !== null && (
        <MediaViewer
          medias={medias}
          total={complete ? medias.length : total}
          initialIndex={selectedIndex}
          ensure={ensure}
          refresh={refresh}
          onNeedAll={loadAll}
          onClose={() => setSelectedIndex(null)}
        />
      )}
    </div>
  )
}

export default Medias

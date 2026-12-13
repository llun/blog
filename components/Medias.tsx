'use client'

import cn from 'classnames'
import { VideoIcon } from 'lucide-react'
import React, { FC, useCallback, useEffect, useRef, useState } from 'react'
import { Media, getDescription } from '../libs/apple/media'

import { MediaImage, getThumbnailUrl } from './MediaImage'
import MediaViewer from './MediaViewer'
import { BatchSize, useMediaAssets } from './useMediaAssets'

// Tiles from the end of the grid that start the next batch when they scroll
// into view
const LoadAheadTiles = 10

// Photos the page itself carries: the first two batches. The rest come from
// the album's JSON file once the grid or the viewer needs them.
export const InitialMedias = 2 * BatchSize

interface Props {
  className?: string
  partition: number
  token: string
  // The first photos of the album
  medias: Media[]
  // Photos in the whole album
  total: number
  // JSON file with the whole album, fetched when needed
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
  medias: initialMedias,
  total,
  listUrl,
  className
}) => {
  const [medias, setMedias] = useState(initialMedias)
  const listRequest = useRef<Promise<void> | null>(null)
  // Fetches the whole album once. Photos the page already has keep their
  // objects, so URLs fetched for them are not fetched again.
  const loadAll = useCallback(() => {
    if (medias.length >= total || listRequest.current) return
    listRequest.current = fetch(listUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`${listUrl}: ${response.status}`)
        return response.json() as Promise<Media[]>
      })
      .then((all) => {
        setMedias((current) => {
          const known = new Map(current.map((media) => [media.guid, media]))
          return all.map((media) => known.get(media.guid) ?? media)
        })
      })
      .catch((error) => {
        console.error(error)
        // Try again the next time the grid or the viewer asks
        listRequest.current = null
      })
  }, [listUrl, medias.length, total])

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
    <div className={cn('ride-medias', className)}>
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
            // The viewer wraps around and shows every thumbnail
            loadAll()
          }}
          ref={index === sentinelIndex ? sentinel : undefined}
        >
          <MediaImage
            src={getThumbnailUrl(media)}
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
      {selectedIndex !== null && (
        <MediaViewer
          medias={medias}
          initialIndex={selectedIndex}
          ensure={ensure}
          refresh={refresh}
          onClose={() => setSelectedIndex(null)}
        />
      )}
    </div>
  )
}

export default Medias

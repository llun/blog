'use client'

import cn from 'classnames'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  XIcon
} from 'lucide-react'
import React, {
  CSSProperties,
  FC,
  TouchEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { Media, getDescription } from '../libs/apple/media'
import { Video720p } from '../libs/apple/webstream'
import { StripSizes, thumbnailSrcSet } from '../libs/google/sizes'

import { MediaImage, getLargeUrl, getThumbnailUrl } from './MediaImage'

// The full-screen viewer, ported from activities.next's MediasModal: a
// three-panel track (previous, current, next) that follows a swipe, arrow
// buttons and keys that wrap around, a counter and a thumbnail strip. The
// information button opens a panel about the photo on screen.

// A drag further than this (px) moves to the next photo, shorter snaps back
const MinSwipeDistance = 50
const SwipeDuration = 220
// Thumbnails either side of the current one whose URLs are fetched up front
const ThumbnailWindow = 12
const SwipeIgnoreSelector = 'button, a, video, audio'

interface Props {
  medias: Media[]
  // Photos in the whole album: more than `medias` until its list arrives
  total: number
  initialIndex: number
  ensure: (indices: number[]) => void
  refresh: (index: number) => void
  // Asks for the album's whole list, when a step goes past the photos in hand
  onNeedAll: () => void
  // The list didn't load: the bar offers to try again
  listFailed: boolean
  onRetryList: () => void
  onClose: () => void
}

const getAlt = (media: Media, index: number) =>
  getDescription(media) ||
  `${media.type === 'video' ? 'Video' : 'Photo'} ${index + 1}`

// The saved time is local to where the photo was taken, so it is formatted
// as if it were UTC to show the same hour to every visitor
const TakenFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'UTC'
})
const DateFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeZone: 'UTC'
})

const getTaken = (media: Media) => {
  const taken = media.info?.taken && new Date(`${media.info.taken}Z`)
  if (taken && !Number.isNaN(taken.getTime())) return TakenFormat.format(taken)
  return media.createdAt ? DateFormat.format(media.createdAt) : undefined
}

/** [label, value, spans both columns on a phone]; rows with no value are left out */
const getInfoRows = (media: Media) => {
  const { camera, lens, focal, aperture, shutter, iso } = media.info ?? {}
  const rows: [string, string | undefined, boolean][] = [
    ['Description', getDescription(media), true],
    ['Camera', camera, true],
    ['Lens', lens, true],
    ['Focal length', focal ? `${focal} mm` : undefined, false],
    ['Aperture', aperture ? `f/${aperture}` : undefined, false],
    ['Shutter', shutter ? `${shutter} s` : undefined, false],
    ['ISO', iso ? String(iso) : undefined, false],
    ['Taken', getTaken(media), true]
  ]
  return rows.filter((row): row is [string, string, boolean] => !!row[1])
}

const MediaViewer: FC<Props> = ({
  medias,
  total,
  initialIndex,
  ensure,
  refresh,
  onNeedAll,
  listFailed,
  onRetryList,
  onClose
}) => {
  const [currentIndex, setCurrentIndex] = useState(initialIndex)
  const [dragOffsetX, setDragOffsetX] = useState(0)
  const [isSwipeAnimating, setIsSwipeAnimating] = useState(false)
  const [pendingDirection, setPendingDirection] = useState<-1 | 0 | 1>(0)
  const [isInfoOpen, setIsInfoOpen] = useState(false)
  const touchStartX = useRef<number | null>(null)
  const touchEndX = useRef<number | null>(null)
  const isSwipeGesture = useRef(false)
  const trackRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const thumbnailsRef = useRef<HTMLDivElement>(null)

  const count = medias.length
  const complete = count >= total
  // The photo `by` steps away, wrapping around the album. Until the whole
  // list is in, a step past the photos in hand has nowhere to go (null).
  const step = useCallback(
    (index: number, by: number) => {
      if (complete) return count === 0 ? 0 : (index + by + count) % count
      const target = index + by
      return target >= 0 && target < count ? target : null
    },
    [complete, count]
  )
  const previousIndex = step(currentIndex, -1)
  const nextIndex = step(currentIndex, 1)
  const showNavigation = total > 1

  const go = useCallback(
    (by: -1 | 1) => {
      const target = step(currentIndex, by)
      if (target === null) onNeedAll()
      else setCurrentIndex(target)
    },
    [step, currentIndex, onNeedAll]
  )
  const handlePrevious = useCallback(() => go(-1), [go])
  const handleNext = useCallback(() => go(1), [go])

  // URLs for the photo on screen, its neighbours and nearby thumbnails
  useEffect(() => {
    const indices = [currentIndex]
    if (previousIndex !== null) indices.push(previousIndex)
    if (nextIndex !== null) indices.push(nextIndex)
    for (let offset = 1; offset <= ThumbnailWindow; offset++) {
      indices.push(currentIndex - offset, currentIndex + offset)
    }
    ensure(indices)
  }, [ensure, currentIndex, previousIndex, nextIndex])

  // Keyboard: arrows move, Escape closes
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') onClose()
      if (!showNavigation) return
      if (event.key === 'ArrowLeft') handlePrevious()
      if (event.key === 'ArrowRight') handleNext()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, handlePrevious, handleNext, showNavigation])

  // Lock the page behind, move focus in, and give it back on close
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const { body, documentElement } = document
    body.style.overflow = 'hidden'
    documentElement.style.overflow = 'hidden'
    closeButtonRef.current?.focus()
    return () => {
      body.style.overflow = ''
      documentElement.style.overflow = ''
      previousFocus?.focus?.()
    }
  }, [])

  // Keep the current thumbnail in view
  useEffect(() => {
    const strip = thumbnailsRef.current
    const thumbnail = strip?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!strip || !thumbnail) return
    const left =
      thumbnail.offsetLeft - strip.clientWidth / 2 + thumbnail.clientWidth / 2
    strip.scrollTo({ left, behavior: 'smooth' })
  }, [currentIndex])

  const resetSwipe = () => {
    touchStartX.current = null
    touchEndX.current = null
    isSwipeGesture.current = false
  }

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (!showNavigation || event.touches.length !== 1) return
    const target = event.target as HTMLElement | null
    if (target?.closest(SwipeIgnoreSelector)) {
      resetSwipe()
      return
    }
    isSwipeGesture.current = true
    setIsSwipeAnimating(false)
    setPendingDirection(0)
    touchStartX.current = event.touches[0].clientX
    touchEndX.current = null
  }

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (!isSwipeGesture.current || touchStartX.current === null) return
    touchEndX.current = event.touches[0].clientX
    setDragOffsetX(touchEndX.current - touchStartX.current)
  }

  const handleTouchEnd = () => {
    const startX = touchStartX.current
    const endX = touchEndX.current
    if (!isSwipeGesture.current || startX === null || endX === null) {
      setDragOffsetX(0)
      resetSwipe()
      return
    }

    const distance = endX - startX
    const direction: -1 | 1 = distance < 0 ? 1 : -1
    const far = Math.abs(distance) > MinSwipeDistance
    // Past the photos in hand: snap back while the rest of the album loads
    const blocked = far && step(currentIndex, direction) === null
    if (blocked) onNeedAll()
    setIsSwipeAnimating(true)
    if (far && !blocked) {
      const width = trackRef.current?.clientWidth ?? window.innerWidth
      setPendingDirection(direction)
      setDragOffsetX(direction === 1 ? -width : width)
    } else {
      setPendingDirection(0)
      setDragOffsetX(0)
    }
    resetSwipe()
  }

  const handleTouchCancel = () => {
    setIsSwipeAnimating(false)
    setPendingDirection(0)
    setDragOffsetX(0)
    resetSwipe()
  }

  const handleTransitionEnd = () => {
    if (!isSwipeAnimating) return
    if (pendingDirection !== 0) {
      const target = step(currentIndex, pendingDirection)
      if (target !== null) setCurrentIndex(target)
    }
    setPendingDirection(0)
    setIsSwipeAnimating(false)
    setDragOffsetX(0)
  }

  const panels = showNavigation
    ? [previousIndex, currentIndex, nextIndex]
    : [currentIndex]

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      className="media-viewer"
      onClick={onClose}
    >
      <div className="media-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <div className="media-viewer-status">
          <span className="media-viewer-count" aria-live="polite">
            {showNavigation && `${currentIndex + 1} / ${total}`}
          </span>
          {listFailed && (
            <button
              type="button"
              className="media-viewer-retry"
              onClick={onRetryList}
              aria-label="The rest of this album didn’t load. Try again"
            >
              Try again
            </button>
          )}
        </div>
        <div className="media-viewer-actions">
          <button
            type="button"
            className="media-viewer-button"
            onClick={() => setIsInfoOpen((value) => !value)}
            aria-label="Information"
            aria-pressed={isInfoOpen}
            aria-controls={isInfoOpen ? 'media-viewer-info' : undefined}
          >
            <InfoIcon aria-hidden="true" />
          </button>
          <button
            ref={closeButtonRef}
            type="button"
            className="media-viewer-button"
            onClick={onClose}
            aria-label="Close media viewer"
          >
            <XIcon aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="media-viewer-body">
        <div className="media-viewer-stage">
          {showNavigation && (
            <>
              <button
                type="button"
                className="media-viewer-arrow media-viewer-arrow-previous"
                onClick={(e) => {
                  e.stopPropagation()
                  handlePrevious()
                }}
                aria-label="Previous media"
              >
                <ChevronLeftIcon aria-hidden="true" />
              </button>
              <button
                type="button"
                className="media-viewer-arrow media-viewer-arrow-next"
                onClick={(e) => {
                  e.stopPropagation()
                  handleNext()
                }}
                aria-label="Next media"
              >
                <ChevronRightIcon aria-hidden="true" />
              </button>
            </>
          )}

          <div
            ref={trackRef}
            className="media-viewer-viewport"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
          >
            <div
              className={cn('media-viewer-track', {
                'media-viewer-track-single': !showNavigation
              })}
              style={
                showNavigation
                  ? {
                      transform: `translateX(calc(-100% / 3 + ${dragOffsetX}px))`,
                      transition: isSwipeAnimating
                        ? `transform ${SwipeDuration}ms ease-out`
                        : 'none'
                    }
                  : undefined
              }
              onTransitionEnd={handleTransitionEnd}
            >
              {panels.map((index, panel) => {
                // A neighbour still on its way with the rest of the album
                if (index === null) {
                  return (
                    <div
                      key={`empty-${panel}`}
                      className="media-viewer-panel"
                      aria-hidden="true"
                    />
                  )
                }
                const media = medias[index]
                const isCurrent = panel === (showNavigation ? 1 : 0)
                return (
                  <div
                    // A two-photo album shows the same photo on both sides
                    key={`${media.guid}-${panel}`}
                    className="media-viewer-panel"
                    aria-hidden={!isCurrent}
                  >
                    <ViewerMedia
                      media={media}
                      index={index}
                      isCurrent={isCurrent}
                      onError={() => refresh(index)}
                    />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
        {isInfoOpen && (
          <aside
            id="media-viewer-info"
            className="media-viewer-info"
            aria-label="Information"
            onClick={(e) => e.stopPropagation()}
          >
            <dl>
              {getInfoRows(medias[currentIndex]).map(([label, value, wide]) => (
                <div
                  key={label}
                  className={cn({ 'media-viewer-info-wide': wide })}
                >
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </aside>
        )}
      </div>

      {showNavigation && (
        <div
          ref={thumbnailsRef}
          className="media-viewer-thumbnails"
          onClick={(e) => e.stopPropagation()}
        >
          {medias.map((media, index) => (
            <button
              key={media.guid}
              type="button"
              className={cn('media-viewer-thumbnail', {
                'media-viewer-thumbnail-current': index === currentIndex
              })}
              aria-current={index === currentIndex ? 'true' : undefined}
              aria-label={`Show ${getAlt(media, index).toLowerCase()}`}
              onClick={() => setCurrentIndex(index)}
            >
              <MediaImage
                src={getThumbnailUrl(media)}
                srcSet={thumbnailSrcSet(
                  getThumbnailUrl(media),
                  media.width,
                  media.height
                )}
                sizes={StripSizes}
                alt=""
                className="media-viewer-thumbnail-image"
                onError={() => refresh(index)}
              />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body
  )
}

interface ViewerMediaProps {
  media: Media
  index: number
  isCurrent: boolean
  onError: () => void
}

const ViewerMedia: FC<ViewerMediaProps> = ({
  media,
  index,
  isCurrent,
  onError
}) => {
  const ratio =
    media.width > 0 && media.height > 0 ? media.width / media.height : 1
  const poster = getLargeUrl(media)
  const video = media.derivatives[Video720p]?.url

  return (
    // Sized to the photo's own shape, so it shimmers in place while loading.
    // A click on it doesn't reach the backdrop, which closes the viewer.
    <div
      className="media-viewer-frame"
      style={{ '--ratio': ratio } as CSSProperties}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Only the photo on screen plays, so a neighbour never plays unseen */}
      {media.type === 'video' && isCurrent && video ? (
        <video
          key={video}
          src={video}
          poster={poster}
          controls
          autoPlay
          playsInline
          controlsList="nodownload"
          aria-label={getAlt(media, index)}
          className="media-viewer-media"
          onError={onError}
        />
      ) : (
        <MediaImage
          src={poster}
          alt={getAlt(media, index)}
          loading="eager"
          width={media.width || undefined}
          height={media.height || undefined}
          className="media-viewer-media"
          onError={onError}
        />
      )}
    </div>
  )
}

export default MediaViewer

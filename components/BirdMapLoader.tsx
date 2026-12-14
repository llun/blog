'use client'

import React, { FC, useCallback, useEffect, useRef, useState } from 'react'

type BirdMapComponent = typeof import('./BirdMap').default

interface Props {
  dataPath: string
}

// The map code (mapbox-gl, about 530 KB Brotli with its CSS) loads only when
// the map comes within 600 px of the screen. A static import put it on every
// album page, with or without a map. The box keeps the map's size, so
// nothing moves when it arrives.
const BirdMapLoader: FC<Props> = ({ dataPath }) => {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [BirdMap, setBirdMap] = useState<BirdMapComponent | null>(null)
  // No WebGL, or the map code failed to load: the whole section goes, as it
  // did before when Mapbox threw
  const [failed, setFailed] = useState(false)
  const onFail = useCallback(() => setFailed(true), [])

  useEffect(() => {
    const element = box.current
    if (!element || near) return
    if (!('IntersectionObserver' in window)) {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      { rootMargin: '600px 0px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])

  useEffect(() => {
    if (!near) return
    let current = true
    import('./BirdMap').then(
      (module) => {
        // A function in state needs the updater form
        if (current) setBirdMap(() => module.default)
      },
      (error) => {
        console.warn('Cannot load bird map', error)
        if (current) setFailed(true)
      }
    )
    return () => {
      current = false
    }
  }, [near])

  if (failed) return null
  return (
    <section>
      <h2 className="album-section-title">Where I saw it</h2>
      <div ref={box} className="h-[250px] md:h-[400px]">
        {BirdMap && <BirdMap dataPath={dataPath} onFail={onFail} />}
      </div>
    </section>
  )
}

export default BirdMapLoader

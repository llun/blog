'use client'

import dynamic from 'next/dynamic'
import React, { FC, useCallback, useEffect, useRef, useState } from 'react'

// mapbox-gl (about 550 KB Brotli) loads only when the map is about to scroll
// into view, never on albums without one
const BirdMap = dynamic(() => import('./BirdMap'), { ssr: false })

interface Props {
  dataPath: string
}

const BirdMapLoader: FC<Props> = ({ dataPath }) => {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [failed, setFailed] = useState(false)
  // Mapbox throws without WebGL: hide the whole section, as before
  const onFail = useCallback(() => setFailed(true), [])

  useEffect(() => {
    const element = box.current
    if (!element || near) return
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

  if (failed) return null
  return (
    <section>
      <h2 className="album-section-title">Where I saw it</h2>
      <div ref={box} className="h-[250px] md:h-[400px]">
        {near && <BirdMap dataPath={dataPath} onFail={onFail} />}
      </div>
    </section>
  )
}

export default BirdMapLoader

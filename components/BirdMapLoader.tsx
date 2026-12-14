'use client'

import React, { FC, useCallback, useEffect, useState } from 'react'

type BirdMapComponent = typeof import('./BirdMap').default

interface Props {
  dataPath: string
}

// The map code (mapbox-gl and its CSS, the largest script on the site) loads
// only on pages that show a map, once the page is ready. A static import put
// it on every album page and made each one wait for it. The box keeps the
// map's size, so nothing moves when the map arrives.
const BirdMapLoader: FC<Props> = ({ dataPath }) => {
  const [BirdMap, setBirdMap] = useState<BirdMapComponent | null>(null)
  // No WebGL, or the map code failed to load: the whole section goes, as it
  // did before when Mapbox threw
  const [failed, setFailed] = useState(false)
  const onFail = useCallback(() => setFailed(true), [])

  useEffect(() => {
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
  }, [])

  if (failed) return null
  return (
    <section>
      <h2 className="album-section-title">Where I saw it</h2>
      <div className="h-[250px] md:h-[400px]">
        {BirdMap && <BirdMap dataPath={dataPath} onFail={onFail} />}
      </div>
    </section>
  )
}

export default BirdMapLoader

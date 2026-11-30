'use client'

import mapboxgl, { Map } from 'mapbox-gl'
import { useTheme } from 'next-themes'
import React, { FC, useEffect, useRef, useState } from 'react'

import { MAPBOX_PUBLIC_KEY } from '@/libs/config'

import 'mapbox-gl/dist/mapbox-gl.css'

mapboxgl.accessToken = MAPBOX_PUBLIC_KEY

interface Props {
  dataPath: string
}

// One dot for each place the species was photographed.
const BirdMap: FC<Props> = ({ dataPath }) => {
  const mapEl = useRef<HTMLDivElement>(null)
  const { resolvedTheme } = useTheme()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = mapEl.current
    if (!element) return

    const dark = resolvedTheme === 'dark'
    let map: Map
    try {
      map = new mapboxgl.Map({
        container: element,
        style: dark
          ? 'mapbox://styles/mapbox/dark-v11'
          : 'mapbox://styles/mapbox/light-v10',
        center: [10, 50],
        zoom: 3
      })
    } catch (error) {
      // Mapbox throws without WebGL (some crawlers and link previewers); only
      // the map goes, not the page.
      console.warn('Cannot start bird map', error)
      setFailed(true)
      return
    }
    map.on('load', async () => {
      const data = (await (await fetch(dataPath)).json()) as {
        type: 'FeatureCollection'
        features: { geometry: { coordinates: [number, number] } }[]
      }
      map.addSource('photos', { type: 'geojson', data: dataPath })
      map.addLayer({
        id: 'photos',
        type: 'circle',
        source: 'photos',
        paint: {
          'circle-radius': 6,
          'circle-color': dark ? '#ffffff' : '#000000',
          'circle-stroke-width': 2,
          'circle-stroke-color': dark ? '#000000' : '#ffffff'
        }
      })
      const bounds = new mapboxgl.LngLatBounds()
      for (const feature of data.features) {
        bounds.extend(feature.geometry.coordinates)
      }
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 60, maxZoom: 9 })
    })
    return () => map.remove()
  }, [dataPath, resolvedTheme])

  if (failed) return null
  return (
    <section>
      <h2 className="album-section-title">Where I saw it</h2>
      <div ref={mapEl} className="h-[250px] md:h-[400px]" />
    </section>
  )
}

export default BirdMap

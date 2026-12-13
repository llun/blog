'use client'

import mapboxgl, { Map } from 'mapbox-gl'
import React, { FC, useEffect, useRef } from 'react'

import { MAPBOX_PUBLIC_KEY } from '@/libs/config'
import { useResolvedTheme } from './useResolvedTheme'

import 'mapbox-gl/dist/mapbox-gl.css'

mapboxgl.accessToken = MAPBOX_PUBLIC_KEY

interface Props {
  dataPath: string
  onFail: () => void
}

// One dot for each place the species was photographed.
const BirdMap: FC<Props> = ({ dataPath, onFail }) => {
  const mapEl = useRef<HTMLDivElement>(null)
  const resolvedTheme = useResolvedTheme()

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
      onFail()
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
  }, [dataPath, resolvedTheme, onFail])

  return <div ref={mapEl} className="h-full w-full" />
}

export default BirdMap

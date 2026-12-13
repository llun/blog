import fs from 'fs'
import { Metadata } from 'next'
import Breadcrumbs from '../../../../../../components/Breadcrumbs'
import JsonLd from '../../../../../../components/JsonLd'
import React from 'react'

import Medias from '../../../../../../components/Medias'
import RideStats from '../../../../../../components/RideStats'
import PageHead from '../../../../../../components/PageHead'
import RideNav from '../../../../../../components/RideNav'
import { getMediaList } from '../../../../../../libs/apple/media'
import { fetchStream } from '../../../../../../libs/apple/webstream'
import { withMediaInfo } from '../../../../../../libs/gallery'

import {
  COUNTRIES_DATA,
  COUNTRY,
  countryIntro,
  getCountryCrumbs,
  getCountryJsonLd,
  getCountryMetadata
} from '../../countries'

interface Props {
  params: Promise<{ country: string }>
}

export const generateStaticParams = async () => {
  return [
    { country: COUNTRY.NETHERLANDS },
    { country: COUNTRY.SINGAPORE },
    { country: COUNTRY.SLOVENIA }
  ]
}

export const generateMetadata = async ({
  params
}: Props): Promise<Metadata> => {
  const { country } = await params
  return getCountryMetadata(country as COUNTRY, 'photos')
}

const RideGallery = async ({ params }: Props) => {
  const { country } = await params
  const { name, rideStat, galleryToken } = COUNTRIES_DATA[country as COUNTRY]

  // MEASUREMENT ONLY (not for merge): real album data dumped on the Mac
  const fixtureFile = process.env.BLOG_FIXTURES
    ? `${process.env.BLOG_FIXTURES}/ride-${country}.json`
    : null
  const fixture =
    fixtureFile && fs.existsSync(fixtureFile)
      ? JSON.parse(fs.readFileSync(fixtureFile, 'utf8'))
      : null
  const stream = fixture
    ? { partition: fixture.partition }
    : await fetchStream(galleryToken)
  const medias = fixture ? fixture.medias : withMediaInfo(
    `ride-${country}`,
    stream
      ? getMediaList(stream as never).sort(
          (first, second) => second.createdAt - first.createdAt
        )
      : []
  )

  return (
    <>
      <JsonLd data={getCountryJsonLd(country as COUNTRY, 'photos')} />
      <Breadcrumbs crumbs={getCountryCrumbs(country as COUNTRY, 'photos')} />
      <PageHead title={name} meta="Ride photos" />
      <RideNav current={{ country, view: 'photos' }} />
      <p className="ride-intro">
        {countryIntro(COUNTRIES_DATA[country as COUNTRY], 'photos')}
      </p>
      <div className="ride-sections">
        <RideStats stats={rideStat} />
        <Medias
          partition={stream?.partition ?? 0}
          token={galleryToken}
          medias={medias}
        />
      </div>
    </>
  )
}

export default RideGallery

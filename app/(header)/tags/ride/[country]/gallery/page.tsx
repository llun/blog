import { Metadata } from 'next'
import Breadcrumbs from '../../../../../../components/Breadcrumbs'
import JsonLd from '../../../../../../components/JsonLd'
import React from 'react'

import { InitialMedias } from '../../../../../../components/mediaBatches'
import Medias from '../../../../../../components/Medias'
import RideStats from '../../../../../../components/RideStats'
import PageHead from '../../../../../../components/PageHead'
import RideNav from '../../../../../../components/RideNav'
import { getRideMedias } from '../../../../../../libs/rideGallery'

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

  const { medias, partition } = await getRideMedias(country)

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
          key={galleryToken}
          partition={partition}
          token={galleryToken}
          medias={medias.slice(0, InitialMedias)}
          total={medias.length}
          listUrl={`/photos/ride-${country}.json`}
        />
      </div>
    </>
  )
}

export default RideGallery

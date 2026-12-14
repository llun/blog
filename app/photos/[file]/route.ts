import {
  COUNTRIES_DATA,
  COUNTRY
} from '../../(header)/tags/ride/countries'
import { getAlbum, getAllAlbums, getRidePhotos } from '../../../libs/gallery'

// Every album's whole photo list as a static JSON file, /photos/<name>.json
// (photoListUrl). Album pages carry only their first photos and fetch the rest
// from here when the grid or the viewer needs them.
export const dynamic = 'force-static'
export const dynamicParams = false

const RidePrefix = 'ride-'

export const generateStaticParams = async () => [
  ...getAllAlbums().map(({ name }) => ({ file: `${name}.json` })),
  ...Object.values(COUNTRY).map((country) => ({
    file: `${RidePrefix}${country}.json`
  }))
]

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params
  const name = file.replace(/\.json$/, '')
  if (name.startsWith(RidePrefix)) {
    const country = name.slice(RidePrefix.length) as COUNTRY
    const { galleryToken } = COUNTRIES_DATA[country]
    const { medias } = await getRidePhotos(country, galleryToken)
    return Response.json(medias)
  }
  const data = await getAlbum(name)
  // A page whose list is missing would stop at its first photos: fail the
  // build instead of writing an empty list
  if (!data) throw new Error(`/photos/${file}: no album named ${name}`)
  return Response.json(data.medias)
}

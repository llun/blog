import { getAlbum, getAllAlbums } from '../../../libs/gallery'
import { RIDE_GALLERY_TOKENS, getRideMedias } from '../../../libs/rideGallery'

// Every album's full photo list as a static JSON file, /photos/<album>.json.
// Album pages carry only the first photos and fetch the rest from here when
// the grid or the viewer needs them.
export const dynamic = 'force-static'
export const dynamicParams = false

const RidePrefix = 'ride-'

export const generateStaticParams = async () => [
  ...getAllAlbums().map(({ name }) => ({ file: `${name}.json` })),
  ...Object.keys(RIDE_GALLERY_TOKENS).map((country) => ({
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
    const { medias } = await getRideMedias(name.slice(RidePrefix.length))
    return Response.json(medias)
  }
  const data = await getAlbum(name)
  return Response.json(data?.medias ?? [])
}

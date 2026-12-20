import _ from 'lodash'

import { getPostVersion } from '../../../../libs/blog'
import { isSinglePathSegment } from '../../../../libs/utils'

// The post (original or translation) at a /posts/... path, shared by the
// page and its layout
export const getPost = _.memoize(
  (segment: string[]) => {
    if (!segment.every(isSinglePathSegment)) {
      return null
    }
    return getPostVersion(segment, true)
  },
  (segment: string[]) => JSON.stringify(segment)
)

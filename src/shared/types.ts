export type CaptureItem = {
  videoId:string
  isShort?:boolean
  title:string
  channel:string
  surface:'home'|'sidebar'|'endscreen'
  capturedAt:number
}

export type Watched = Omit<CaptureItem, 'surface'>

export function videoUrl(item: Watched) {
  return 'https://www.youtube.com/' + (item.isShort ? 'shorts/' : 'watch?v=') + item.videoId
}

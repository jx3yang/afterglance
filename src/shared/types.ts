export type CaptureItem = {
  videoId:string
  isShort?:boolean
  title:string
  channel:string
  surface:'home'|'sidebar'|'endscreen'
  capturedAt:number
}

export function videoUrl(item: CaptureItem) {
  return 'https://www.youtube.com/' + (item.isShort ? 'shorts/' : 'watch?v=') + item.videoId
}

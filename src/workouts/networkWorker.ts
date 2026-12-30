/** Runs as a Worker of its own, so that the page keeps moving. */
import { networkOf, type Route } from './network'

self.onmessage = ({ data }: MessageEvent<Route[]>) => self.postMessage(networkOf(data))

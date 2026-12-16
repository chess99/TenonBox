import { asset } from '../../server.ts'

export const runtime = 'nodejs'
export function GET() { return asset('robots.txt') }

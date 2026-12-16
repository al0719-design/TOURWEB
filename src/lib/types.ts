export type TripStatus = 'planning' | 'traveling' | 'ended'
export type Role = 'owner' | 'editor' | 'viewer'

export interface Trip {
  id: string
  name: string
  start_date: string
  end_date: string
  party_size: number
  pin: string
  status: TripStatus
  owner_id: string
  claude_project_url: string | null
}

export interface MyTrip extends Trip {
  role: Role
}

export interface ItineraryItem {
  id: string
  trip_id: string
  day: string
  sort_order: number
  start_time: string | null
  title: string
  category: string
  is_scheduled: boolean
  place_name: string | null
  address: string | null
  lat: number | null
  lng: number | null
  note: string | null
  done: boolean
}

export interface TripTask {
  id: string
  trip_id: string
  kind: string
  title: string
  url: string | null
  due_at: string | null
  done: boolean
  note?: string | null
}

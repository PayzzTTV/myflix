/**
 * A messy "Downloads"-like library used by tests and by `npm run fixtures`.
 * Sizes are in MB; files are created sparse so they take almost no disk space.
 */
export interface FixtureEntry {
  path: string
  mb: number
  /** modified "now" (still downloading) instead of yesterday */
  fresh?: boolean
}

const BIG = 400

export const FIXTURE_TREE: FixtureEntry[] = [
  // One folder per season, flat videos
  { path: 'Breaking Bad/Season 1/Breaking.Bad.S01E01.720p.BluRay.x264-DEMAND.mkv', mb: BIG },
  { path: 'Breaking Bad/Season 1/Breaking.Bad.S01E02.720p.BluRay.x264-DEMAND.mkv', mb: BIG },
  { path: 'Breaking Bad/Season 1/Breaking.Bad.S01E03.720p.BluRay.x264-DEMAND.mkv', mb: BIG },
  { path: 'Breaking Bad/Season 2/E01.mkv', mb: BIG },
  { path: 'Breaking Bad/Season 2/E02.mkv', mb: BIG },
  { path: 'Breaking Bad/Season 2/Breaking Bad - Behind the Scenes.mkv', mb: 200 }, // movie-looking file inside a show folder
  // Loose release-named files of the same show + a lower-quality duplicate
  { path: 'Breaking.Bad.S02E03.MULTi.1080p.WEB.x265-GRP.mkv', mb: 900 },
  { path: 'Breaking.Bad.S02E03.FRENCH.720p.HDTV.x264-OLD.mkv', mb: 350 },
  // One sub-folder per episode (video + nfo + srt), season pack folder
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE.mkv', mb: BIG },
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE.nfo', mb: 0.01 },
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E01.MULTi.1080p.WEB.x265-GROUPE.fr.srt', mb: 0.05 },
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E02.MULTi.1080p.WEB.x265-GROUPE.mkv', mb: BIG },
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E02.MULTi.1080p.WEB.x265-GROUPE/Show.Name.S02E02.MULTi.1080p.WEB.x265-GROUPE.nfo', mb: 0.01 },
  { path: 'Show.Name.S02.MULTi.1080p.WEB.x265-GROUPE/Sample/show.name.s02e01.sample.mkv', mb: 30 },
  { path: 'Show.Name.S01E05.MULTi.1080p.WEB.x265-GROUPE.mkv', mb: BIG },
  // French naming
  { path: 'Kaamelott Saison 1 Episode 1.avi', mb: 120 },
  { path: 'Kaamelott Saison 1 Episode 2.avi', mb: 120 },
  // Anime
  { path: '[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv', mb: BIG },
  { path: '[SubsPlease] Frieren - 02 (1080p) [EFGH5678].mkv', mb: BIG },
  // Movies
  { path: 'The.Matrix.1999.1080p.BluRay.x264-GRP.mkv', mb: 2000 },
  { path: 'Oppenheimer (2023)/Oppenheimer.2023.1080p.WEB.mkv', mb: 2500 },
  { path: 'Oppenheimer (2023)/Oppenheimer.2023.1080p.WEB.srt', mb: 0.1 },
  { path: 'Oppenheimer (2023)/poster.jpg', mb: 0.3 },
  { path: 'Inception (2010).mkv', mb: 1800 },
  { path: 'Le.Fabuleux.Destin.d.Amelie.Poulain.2001.FRENCH.720p.mkv', mb: 900 },
  { path: 'Short Film/Short.Film.2020.mp4', mb: 10 }, // small but alone in its folder -> kept
  // Noise that must be ignored
  { path: 'Small Clip.mp4', mb: 5 },
  { path: 'Inception.Trailer.mkv', mb: 80 },
  { path: 'Downloading.Show.S01E01.1080p.mkv', mb: 300 },
  { path: 'Downloading.Show.S01E01.1080p.mkv.aria2', mb: 0.01 },
  { path: 'Movie.In.Progress.2024.1080p.mkv.part', mb: 700 },
  { path: 'Still.Writing.S01E01.mkv', mb: 300, fresh: true },
  { path: '.hidden/Secret.S01E01.mkv', mb: BIG },
  { path: 'notes.txt', mb: 0.001 },
  { path: 'code/project/index.ts', mb: 0.01 }
]

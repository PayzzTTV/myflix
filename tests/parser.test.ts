import { describe, expect, it } from 'vitest'

/** toMatchObject, but `undefined` in the expectation means "absent or undefined". */
function expectParsed(actual: ParsedMedia, expected: Partial<ParsedMedia>): void {
  const defined = Object.fromEntries(Object.entries(expected).filter(([, v]) => v !== undefined))
  expect(actual).toMatchObject(defined)
  for (const [k, v] of Object.entries(expected)) if (v === undefined) expect(actual[k as keyof ParsedMedia]).toBeUndefined()
}
import { cleanTitle, matchSeasonFolder, parseMediaPath, type ParsedMedia } from '../src/main/library/parser'

type Case = [path: string, expected: Partial<ParsedMedia>, rootName?: string]

const episodes: Case[] = [
  // --- Classic SxxEyy release names
  ['Show.Name.S02E05.MULTi.1080p.WEB.x265-GROUPE.mkv', { kind: 'episode', title: 'Show Name', season: 2, episode: 5, resolution: 1080 }],
  ['Breaking.Bad.S01E01.720p.BluRay.x264-DEMAND.mkv', { title: 'Breaking Bad', season: 1, episode: 1, resolution: 720 }],
  ['the.office.us.s03e12.hdtv.xvid-lol.avi', { title: 'The Office Us', season: 3, episode: 12 }],
  ['Game of Thrones - S08E06 - The Iron Throne.mkv', { title: 'Game of Thrones', season: 8, episode: 6, episodeTitle: 'The Iron Throne' }],
  ['Dark.S03E08.FRENCH.WEBRip.x264-WEEDS.mp4', { title: 'Dark', season: 3, episode: 8 }],
  ['Le.Bureau.des.Legendes.S05E10.FRENCH.1080p.CANAL+.WEB-DL.DD5.1.H.264-FRATERNiTY.mkv', { title: 'Le Bureau des Legendes', season: 5, episode: 10, resolution: 1080 }],
  ['Lupin.S01E03.VOSTFR.2160p.NF.WEB-DL.DDP5.1.Atmos.DV.HDR.HEVC-GRP.mkv', { title: 'Lupin', season: 1, episode: 3, resolution: 2160 }],
  ['Severance.S02E01.Hello.Ms.Cobel.1080p.ATVP.WEB-DL.DDP5.1.H.264-NTb.mkv', { title: 'Severance', season: 2, episode: 1, episodeTitle: 'Hello Ms Cobel' }],
  ['Doctor.Who.2005.S10E01.720p.HDTV.x264-FoV.mkv', { title: 'Doctor Who', year: 2005, season: 10, episode: 1 }],
  ['Marvels.Agents.of.S.H.I.E.L.D.S01E01.720p.HDTV.X264-DIMENSION.mkv', { title: 'Marvels Agents of S.H.I.E.L.D.', season: 1, episode: 1 }],
  ['Mr.Robot.S04E13.REPACK.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.mkv', { title: 'Mr Robot', season: 4, episode: 13 }],
  ['Grey\'s.Anatomy.S19E01.1080p.WEB.h264-GOSSIP.mkv', { title: "Grey's Anatomy", season: 19, episode: 1 }],
  ['Show Name (2019) - S01E02 - Title of Ep [WEBDL-1080p].mkv', { title: 'Show Name', year: 2019, season: 1, episode: 2, episodeTitle: 'Title of Ep' }],
  ['BREAKING BAD S02E03.mkv', { title: 'Breaking Bad', season: 2, episode: 3 }],
  ['show.name.s1e2.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show.Name.S01.E02.1080p.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show Name S01 E02.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show_Name_S01E02_720p.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show.Name.S01EP02.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show.Name.S2024E01.mkv', { kind: 'movie' }], // 4-digit season is not a season marker
  ['The.Big.Bang.Theory.S03E23.FiNAL.MULTi.1080p.WEB.H265-CHiLL.mkv', { title: 'The Big Bang Theory', season: 3, episode: 23, episodeTitle: undefined }],
  // --- Ranges
  ['Show.Name.S01E01-E02.1080p.mkv', { title: 'Show Name', season: 1, episode: 1, episodeEnd: 2 }],
  ['Show.Name.S01E01E02.mkv', { season: 1, episode: 1, episodeEnd: 2 }],
  ['Show.Name.S01E01-02.720p.mkv', { season: 1, episode: 1, episodeEnd: 2 }],
  ['Show.Name.S01E05-1080p.mkv', { season: 1, episode: 5, episodeEnd: undefined }],
  // --- 1x02
  ['Friends 1x02 The One with the Sonogram.avi', { title: 'Friends', season: 1, episode: 2, episodeTitle: 'The One with the Sonogram' }],
  ['Friends.10x17.mkv', { title: 'Friends', season: 10, episode: 17 }],
  ['Show.1920x1080.mkv', { kind: 'movie' }],
  // --- Words
  ['Kaamelott Saison 1 Episode 2.mkv', { title: 'Kaamelott', season: 1, episode: 2 }],
  ['Kaamelott - Saison 3 - Épisode 14 - Le Tourment.avi', { title: 'Kaamelott', season: 3, episode: 14 }],
  ['Show Name Season 1 Episode 10.mp4', { title: 'Show Name', season: 1, episode: 10 }],
  ['Show Name Season 2 - 05.mkv', { title: 'Show Name', season: 2, episode: 5 }],
  // --- Season folders + bare episode numbers
  ['Breaking Bad/Season 2/Breaking.Bad.S02E05.mkv', { title: 'Breaking Bad', season: 2, episode: 5 }],
  ['Breaking Bad/Season 2/E05.mkv', { title: 'Breaking Bad', season: 2, episode: 5, titleSource: 'folder' }],
  ['Breaking Bad/Saison 3/Episode 7.mkv', { title: 'Breaking Bad', season: 3, episode: 7, titleSource: 'folder' }],
  ['Breaking Bad/S04/05 - Hermanos.mkv', { title: 'Breaking Bad', season: 4, episode: 5, episodeTitle: 'Hermanos' }],
  ['Les Revenants/Saison 01/03.mkv', { title: 'Les Revenants', season: 1, episode: 3 }],
  ['Show.Name.S02.1080p.WEB.x264-GRP/Show.Name.E05.mkv', { title: 'Show Name', season: 2, episode: 5 }],
  ['Show.Name.S02.MULTi.1080p.WEB.x265-GRP/E05.mkv', { title: 'Show Name', season: 2, episode: 5 }],
  ['Show Name - Saison 2 [1080p]/Show Name - 05.mkv', { title: 'Show Name', season: 2, episode: 5 }],
  ['Downloads/Season 1/S01E02.mkv', { kind: 'episode', title: '', titleSource: 'none', season: 1, episode: 2 }],
  ['The Wire/Specials/The.Wire.S00E01.mkv', { title: 'The Wire', season: 0, episode: 1 }],
  ['The Wire/Specials/Episode 1.mkv', { title: 'The Wire', season: 0, episode: 1 }],
  // --- Per-episode sub-folders (video + nfo/srt)
  ['Show.Name.S01.1080p/Show.Name.S01E02.1080p.WEB-GRP/Show.Name.S01E02.1080p.WEB-GRP.mkv', { title: 'Show Name', season: 1, episode: 2 }],
  ['Show.Name.S01.1080p/Show.Name.S01E03.1080p.WEB-GRP/a1b2c3d4e5f6.mkv', { title: 'Show Name', season: 1, episode: 3 }],
  ['Show.Name.S01E04.FRENCH.720p/video.mkv', { title: 'Show Name', season: 1, episode: 4 }],
  // --- Anime
  ['[SubsPlease] Frieren - 05 (1080p) [ABCD1234].mkv', { title: 'Frieren', season: 1, episode: 5, absolute: true, seasonGuessed: true }],
  ['[Erai-raws] One Piece - 1085 [1080p][Multiple Subtitle].mkv', { title: 'One Piece', episode: 1085, absolute: true }],
  ['[SubsPlease] Jujutsu Kaisen S2 - 05 (1080p) [HASH].mkv', { title: 'Jujutsu Kaisen', season: 2, episode: 5 }],
  ['Frieren/Saison 1/[SubsPlease] Frieren - 12 (1080p).mkv', { title: 'Frieren', season: 1, episode: 12, absolute: undefined }],
  ['One.Piece.E1001.VOSTFR.1080p.mkv', { title: 'One Piece', episode: 1001, seasonGuessed: true }],
  ['Naruto Shippuden - 001v2 [720p].mkv', { title: 'Naruto Shippuden', episode: 1, absolute: true }],
  // --- Torrent site prefixes
  ['[ www.Torrent9.cv ] Show.Name.S01E02.FRENCH.HDTV.avi', { title: 'Show Name', season: 1, episode: 2 }],
  ['www.Cpasbien.io - Show.Name.S01E03.FRENCH.mkv', { title: 'Show Name', season: 1, episode: 3 }],
  // --- Title from folder when file name is only an episode marker
  ['Stranger Things/S03E01.mkv', { title: 'Stranger Things', season: 3, episode: 1, titleSource: 'folder' }],
  ['Séries/Stranger Things (2016)/Saison 2/S02E04.mkv', { title: 'Stranger Things', year: 2016, season: 2, episode: 4 }],
  ['S01E05.mkv', { title: 'Breaking Bad', titleSource: 'root', season: 1, episode: 5 }, 'Breaking Bad'],
  ['S01E05.mkv', { title: '', titleSource: 'none' }, 'Downloads']
]

const movies: Case[] = [
  ['The.Matrix.1999.1080p.BluRay.x264-GRP.mkv', { kind: 'movie', title: 'The Matrix', year: 1999, resolution: 1080 }],
  ['Inception (2010).mkv', { kind: 'movie', title: 'Inception', year: 2010 }],
  ['Blade.Runner.2049.2017.2160p.UHD.BluRay.x265.mkv', { kind: 'movie', title: 'Blade Runner 2049', year: 2017, resolution: 2160 }],
  ['1917.2019.MULTi.1080p.WEB.mkv', { kind: 'movie', title: '1917', year: 2019 }],
  ['2012.mkv', { kind: 'movie', title: '2012', year: undefined }],
  ['2001.A.Space.Odyssey.1968.REMASTERED.1080p.mkv', { kind: 'movie', title: '2001 A Space Odyssey', year: 1968 }],
  ['Le.Fabuleux.Destin.d.Amelie.Poulain.2001.FRENCH.720p.mkv', { kind: 'movie', title: 'Le Fabuleux Destin d Amelie Poulain', year: 2001 }],
  ['Intouchables.FRENCH.2011.BDRip.XviD.avi', { kind: 'movie', title: 'Intouchables', year: 2011 }],
  ['Dune Part Two 2024 MULTi VFF 2160p WEB-DL DV HDR.mkv', { kind: 'movie', title: 'Dune Part Two', year: 2024 }],
  ['Oppenheimer (2023)/Oppenheimer.2023.1080p.mkv', { kind: 'movie', title: 'Oppenheimer', year: 2023 }],
  ['Oppenheimer (2023)/movie.mkv', { kind: 'movie', title: 'Oppenheimer', year: 2023, titleSource: 'folder' }],
  ['Parasite.2019.KOREAN.1080p/a8f9e7d6c5b4a3.mkv', { kind: 'movie', title: 'Parasite', year: 2019 }],
  ['Amelie/Amelie.mkv', { kind: 'movie', title: 'Amelie' }],
  ['Les Intouchables/Les.Intouchables.mkv', { kind: 'movie', title: 'Les Intouchables' }],
  ['Films/Le Prenom (2012)/Le Prenom.mkv', { kind: 'movie', title: 'Le Prenom', year: 2012 }],
  ['Star.Wars.Episode.4.A.New.Hope.1977.1080p.mkv', { kind: 'movie', title: 'Star Wars Episode 4 A New Hope', year: 1977 }],
  ['Spider-Man.No.Way.Home.2021.1080p.mkv', { kind: 'movie', title: 'Spider-Man No Way Home', year: 2021 }],
  ['E.T.the.Extra-Terrestrial.1982.mkv', { kind: 'movie', title: 'E.T. the Extra-Terrestrial', year: 1982 }],
  ['Mission - Impossible.mkv', { kind: 'movie', title: 'Mission - Impossible' }],
  ['Kill.Bill.Vol.1.2003.mkv', { kind: 'movie', title: 'Kill Bill Vol 1', year: 2003 }],
  ['Movie Title - 2019.mkv', { kind: 'movie', title: 'Movie Title', year: 2019 }],
  ['Le Seigneur des Anneaux - La Communauté de l\'Anneau (2001) VERSION LONGUE.mkv', { kind: 'movie', title: "Le Seigneur des Anneaux - La Communauté de l'Anneau", year: 2001 }],
  ['300.mkv', { kind: 'movie', title: '300' }],
  ['Downloads/Avatar.The.Way.of.Water.2022.HDR.2160p.mkv', { kind: 'movie', title: 'Avatar The Way of Water', year: 2022 }]
]

describe('parseMediaPath — episodes', () => {
  it.each(episodes)('%s', (path, expected, rootName) => {
    expectParsed(parseMediaPath(path, { rootName }), expected)
  })
})

describe('parseMediaPath — movies', () => {
  it.each(movies)('%s', (path, expected, rootName) => {
    expectParsed(parseMediaPath(path, { rootName }), expected)
  })
})

describe('cleanTitle', () => {
  it.each([
    ['Show.Name.', 'Show Name'],
    ['Show Name - ', 'Show Name'],
    ['[Group] Show Name ', 'Show Name'],
    ['the.walking.dead.', 'The Walking Dead'],
    ['Lupin.III.', 'Lupin III']
  ])('%s -> %s', (raw, title) => {
    expect(cleanTitle(raw).title).toBe(title)
  })
})

describe('matchSeasonFolder', () => {
  it.each([
    ['Season 2', 2],
    ['Saison 02', 2],
    ['S03', 3],
    ['Show.Name.S04.1080p.WEB-GRP', 4],
    ['Specials', 0],
    ['Series 5', 5]
  ])('%s -> %i', (name, season) => {
    expect(matchSeasonFolder(name)?.season).toBe(season)
  })
  it.each(['Breaking Bad', 'Show.S01E02', 'Movies 2019', 'Seasons'])('%s -> null', (name) => {
    expect(matchSeasonFolder(name)).toBeNull()
  })
})

it('has at least 60 real-world name cases', () => {
  expect(episodes.length + movies.length).toBeGreaterThanOrEqual(60)
})

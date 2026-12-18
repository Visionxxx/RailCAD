import type { CrossingPreset, CustomTurnoutType } from './custom-turnouts';
import type { Background } from './background';
/** Punkt i lokalt XY-system, meter. X mot øst, Y mot nord (matematisk orientering). */
export type Vec2 = readonly [number, number];

/**
 * Retning på alle spor er i radianer, mot klokka fra +X.
 * Positiv `signedRadiusM` = venstrekurve (sentrum til venstre for kjøreretningen),
 * negativ = høyrekurve.
 */
export interface LineGeometry {
  kind: 'line';
  start: Vec2;
  headingRad: number;
  lengthM: number;
}

export interface ArcGeometry {
  kind: 'arc';
  start: Vec2;
  headingRad: number;
  signedRadiusM: number;
  /** Alltid positiv, 0 < sweep < 2π. Buelengde = |radius| * sweep. */
  sweepRad: number;
}

export type TrackGeometry = LineGeometry | ArcGeometry;

/** Visuell stil for et spor/veksel/kryss: farge (#rrggbb) og strektykkelse i piksler. */
export interface ObjectStyle {
  color?: string;
  width?: number;
}

export interface TrackSegment {
  id: string;
  /** Låst objekt kan ikke flyttes, roteres, redigeres eller slettes før det låses opp. */
  locked?: boolean;
  /** Lag (se `ProjectLayer`). Mangler = standardlaget. */
  layerId?: string;
  /** Visuell stil i tegningen (valgfri): farge og strektykkelse. Påvirker ikke geometri eller kontroller. */
  style?: ObjectStyle;
  type: 'track_segment';
  geometry: TrackGeometry;
}

/** Lengdemål knyttet til et sporobjekt. Måltallet beregnes alltid fra sporets geometri. */
export interface LengthDimension {
  kind: 'length';
  targetId: string;
  /** Sideforskyvning av målelinjen. Positiv = til venstre for sporets kjøreretning. */
  offsetM: number;
}

/** Fritt punkt-til-punkt-mål med egne koordinater. */
export interface DistanceDimension {
  kind: 'distance';
  a: Vec2;
  b: Vec2;
  /** Positiv = til venstre for retningen a → b. */
  offsetM: number;
}

export type DimensionSpec = LengthDimension | DistanceDimension;

export interface DimensionObject {
  id: string;
  /** Låst objekt kan ikke flyttes, roteres, redigeres eller slettes før det låses opp. */
  locked?: boolean;
  /** Lag (se `ProjectLayer`). Mangler = standardlaget. */
  layerId?: string;
  type: 'dimension';
  dimension: DimensionSpec;
}

/**
 * Sporveksel plassert fra biblioteket. Geometrien lagres IKKE – den utledes av katalogoppføringen
 * (`catalogId`) og plasseringen. Plasseringspunktet er stokkskinneskjøten (SS) i stamsporet inn,
 * og `headingRad` er stamsporets retning.
 */
export interface TurnoutPlacement {
  catalogId: string;
  /** Katalogrevisjonen plasseringen ble gjort mot (sporbarhet). */
  catalogRevision: string;
  position: Vec2;
  headingRad: number;
  /** Speiling: `right` speiler hele vekselen (alle grener bytter side). Enkel veksel: retning på avviket. */
  hand: 'left' | 'right';
}

export interface TurnoutObject {
  id: string;
  /** Låst objekt kan ikke flyttes, roteres, redigeres eller slettes før det låses opp. */
  locked?: boolean;
  /** Lag (se `ProjectLayer`). Mangler = standardlaget. */
  layerId?: string;
  /** Visuell stil i tegningen (valgfri): farge og strektykkelse. Påvirker ikke geometri eller kontroller. */
  style?: ObjectStyle;
  type: 'turnout';
  turnout: TurnoutPlacement;
}

/**
 * Sporkryss (diamantkryss, RR): to rette akser som krysser hverandre i M. Geometrien er KUN
 * krysningsvinkelen og lengdene – produktmål (kryssets faktiske lengde) finnes ikke som åpne
 * norske data, så `halfLengthM` er brukerdefinert og objektet er alltid «ikke verifisert».
 */
export interface CrossingPlacement {
  /** Matematisk midtpunkt M (skjæringspunktet mellom aksene). */
  position: Vec2;
  /** Retning på spor A. Spor B ligger `atan(1/ratioN)` mot klokka fra A. */
  headingRad: number;
  /** n i krysningsforholdet 1:n (tan α = 1/n). */
  ratioN: number;
  /** Lengde fra M til hver ende av begge aksene, meter. */
  halfLengthM: number;
  /**
   * Kryssveksel (slip): sirkelbuer med radius R som kobler aksene inne i krysset. Tangentlengden
   * T = R·tan(α/2) fra M må ikke overstige `halfLengthM`.
   * `ab`: bue fra spor A (før M) over til spor B (etter M), svinger mot klokka (enkel kryssveksel).
   * `ba`: bue fra spor B (før M) over til spor A (etter M), svinger med klokka (enkel kryssveksel).
   * `both`: begge (dobbel kryssveksel).
   */
  slip?: { arcs: 'ab' | 'ba' | 'both'; radiusM: number };
}

export interface CrossingObject {
  id: string;
  /** Låst objekt kan ikke flyttes, roteres, redigeres eller slettes før det låses opp. */
  locked?: boolean;
  /** Lag (se `ProjectLayer`). Mangler = standardlaget. */
  layerId?: string;
  /** Visuell stil i tegningen (valgfri): farge og strektykkelse. Påvirker ikke geometri eller kontroller. */
  style?: ObjectStyle;
  type: 'crossing';
  crossing: CrossingPlacement;
}

export type RailObject = TrackSegment | DimensionObject | TurnoutObject | CrossingObject;

export type TrackPortName = 'start' | 'end';
/** Stamspor inn (SS), stamspor ut (bakkant), avvikende spor ut (bakkant). */
export type TurnoutPortName = 'stem_in' | 'stem_out' | 'diverging_out' | 'diverging2_out';
/** Sporkryss: ender på spor A og spor B (A går i retning `headingRad`, B i retning `headingRad + α`). */
export type CrossingPortName = 'a_start' | 'a_end' | 'b_start' | 'b_end';
export type PortName = TrackPortName | TurnoutPortName | CrossingPortName;

export const TRACK_PORTS: readonly TrackPortName[] = ['start', 'end'];
export const TURNOUT_PORTS: readonly TurnoutPortName[] = [
  'stem_in',
  'stem_out',
  'diverging_out',
  'diverging2_out',
];
export const CROSSING_PORTS: readonly CrossingPortName[] = ['a_start', 'a_end', 'b_start', 'b_end'];

/**
 * Eksplisitt topologisk kobling mellom to sporendepunkter.
 * MVP oppretter ingen koblinger (P1), men formatet validerer og bevarer dem.
 */
export interface Connection {
  a: { objectId: string; port: PortName };
  b: { objectId: string; port: PortName };
}

/** Laget alle objekter uten eksplisitt `layerId` ligger på. Finnes alltid. */
export const DEFAULT_LAYER_ID = 'standard';

export interface ProjectLayer {
  id: string;
  name: string;
  visible: boolean;
  /** Objekter på et låst lag kan ikke endres. */
  locked: boolean;
}

export interface ProjectMeta {
  id: string;
  name: string;
  description?: string;
  units: 'm';
  coordinateSystem: { type: 'local_xy' };
}

/** Brukerdefinert kjøretøy for geometriske kontroller (ingen regelverk eller fri profil). */
export interface VehicleParams {
  name: string;
  /** Lengde over buffere/kropp, meter. */
  lengthM: number;
  /** Avstand mellom boggisentre (tapper), meter. */
  bogieCentreM: number;
  /** Største bredde, meter. */
  widthM: number;
  /** Ekstra sideklaring brukeren krever, meter. */
  marginM: number;
}

/**
 * Regler for linjeføring som brukes når frihåndsstreker gjøres om til spor (magisk blyant).
 * Ingen standardverdier – brukeren setter dem ut fra kilden hen bruker.
 */
export interface AlignmentRules {
  /** Minste kurveradius, meter. */
  minRadiusM: number;
  /** Minste rettlinje mellom motkurver (kurver med motsatt svingretning), meter. */
  minReverseStraightM: number;
  /** Minste lengde på hvert element (rettlinje eller kurve), meter. */
  minElementLengthM: number;
  /** Største avvik fra streken før det varsles, meter. */
  maxDeviationM: number;
}

/** Prosjektparametre brukeren selv setter (ingen standardverdier – ingenting er «riktig» uten kilde). */
export interface DesignParameters {
  /** Minste høydeforskjell (skinneoverkant til skinneoverkant) for at en kryssing regnes som planskilt, meter. */
  minVerticalClearanceM?: number;
  vehicle?: VehicleParams;
  /** Regler for magisk blyant (frihånd → spor). */
  alignmentRules?: AlignmentRules;
}

/**
 * Sone tegnet av brukeren: `allowed` = tomt/område man kan bruke, `keepout` = sperret område
 * (f.eks. bygg som ikke skal berøres). Polygon i meter (lokalt XY). Sonene er referanse for
 * planleggingen og påvirker ingen kontroller i RailCAD.
 */
export interface Zone {
  id: string;
  kind: 'allowed' | 'keepout';
  name: string;
  /** Hjørner (minst 3), uten gjentatt startpunkt. */
  points: Vec2[];
}

/**
 * Fri skisse tegnet av brukeren (annotering over planen): linje/polygon eller tekst, med farge og
 * tykkelse. Referanse – påvirker ingen kontroller og tas ikke med i DXF-eksport.
 */
export interface Sketch {
  id: string;
  kind: 'path' | 'text';
  /** path: punkter langs linjen (minst 2). text: ett punkt (tekstens nederste venstre hjørne). */
  points: Vec2[];
  /** path: lukket polygon. */
  closed?: boolean;
  /** Farge #rrggbb. */
  color: string;
  /** Strektykkelse i piksler. */
  width: number;
  /** Fyllfarge #rrggbb for lukkede former (tegnes halvgjennomsiktig). */
  fill?: string;
  text?: string;
  /** Tekstens høyde i meter. */
  sizeM?: number;
}

/** Støttede koordinatsystemer (ETRS89). */
export type CrsId = 'EPSG:25832' | 'EPSG:25833' | 'EPSG:5110';

/**
 * Kobling mellom lokal XY og kartkoordinater: kart = origo + R(rotasjon)·lokal. `rotationRad` 0 betyr
 * at lokal X/Y er rutenettets Ø/N; ellers dreies lokal XY (f.eks. «sann nord»-akser fra OSM).
 */
export interface Georef {
  crs: CrsId;
  /** (Ø, N) i meter i valgt system for lokal (0, 0). */
  origin: Vec2;
  /** Radianer, mot klokka. */
  rotationRad: number;
}

export interface RailProject {
  schemaVersion: string;
  project: ProjectMeta;
  objects: RailObject[];
  connections: Connection[];
  /** Referansebakgrunner (valgfri; mangler i eldre filer). */
  backgrounds?: Background[];
  /** Tomt og sperrede soner tegnet av brukeren (valgfritt; mangler i eldre filer). */
  zones?: Zone[];
  /** Frie skisser (valgfritt; mangler i eldre filer). */
  sketches?: Sketch[];
  /** Kartreferanse (valgfritt; mangler = rent lokalt XY). */
  georef?: Georef;
  /**
   * Kryssende spor brukeren har bekreftet som bevisst (f.eks. planskilt), som objekt-ID-par `a|b`
   * (sortert). Valgfritt felt.
   */
  acknowledgedCrossings?: string[];
  /** Lag utover standardlaget (og evt. endringer i standardlagets synlighet/lås). Valgfritt. */
  layers?: ProjectLayer[];
  /**
   * Kote (høyde, meter) per port, nøkkel `<objektId>:<port>`. Tilkoblede porter deler kote.
   * Mangler = ukjent. Valgfritt.
   */
  portElevations?: Record<string, number>;
  designParameters?: DesignParameters;
  /** Egne veksler (brukerdefinert). Valgfritt. */
  customTurnouts?: CustomTurnoutType[];
  /** Egne forhåndsinnstillinger for sporkryss/kryssveksel. Valgfritt. */
  crossingPresets?: CrossingPreset[];
}

export function isTrack(o: RailObject): o is TrackSegment {
  return o.type === 'track_segment';
}

export function isDimension(o: RailObject): o is DimensionObject {
  return o.type === 'dimension';
}

export function isTurnout(o: RailObject): o is TurnoutObject {
  return o.type === 'turnout';
}

export function isCrossing(o: RailObject): o is CrossingObject {
  return o.type === 'crossing';
}

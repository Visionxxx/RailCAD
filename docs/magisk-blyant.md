# Magisk blyant – plan

Status: versjon 1 og sporvekseldelen av versjon 2 implementert 2026-12-15. Resten av versjon 2 og versjon 3 er plan.

Avvik fra planen under arbeidet:

- Oppdelingen bruker et geometrisk kriterium i stedet for statistisk straff: biter slås sammen så lenge
  sideavviket holder seg under halve `maxDeviationM`. Det knytter oppdelingen direkte til regelen.
- `fitAlignment` tar også `precisionM`, altså hvor presist man kan tegne ved gjeldende zoom (verktøyet
  bruker ca. 4 skjermpiksler). Uten dette ble skjelv i streken til mange småbiter når man tegner
  langt ute. Avvik innenfor tegnepresisjonen gir ikke varsel.
- Kjeden har høyst 12 elementer per strek. Dette holder resultatet rolig og beregningen rask
  (typisk 10–400 ms).
- Etter finjusteringen forenkles kjeden: nesten rette kurver blir rettlinjer, og like naboer slås
  sammen.
- MCP-verktøyene heter `magic_pen_preview` og `magic_pen_build`.
- Hurtigtast: G.

## Idé

Brukeren tegner sporet frihånd. Når hen trykker på den magiske knappen, gjør RailCAD streken om til
ekte spor (rettlinjer og sirkelkurver) som ligger så nær streken som mulig, men som følger reglene
brukeren har satt for prosjektet. Programmet viser hva det måtte endre og hvorfor før noe legges inn.

Prinsipper:

- **Fast algoritme, ikke KI.** Samme strek gir alltid samme resultat, og alt kan testes. Claude kan
  bruke den samme funksjonen via MCP.
- **Ingen innebygde regelverdier.** Prosjektet har allerede prinsippet om at ingenting er «riktig» uten
  kilde (`DesignParameters`). Minsteradius og de andre reglene settes av brukeren. Mangler de, ber
  knappen om dem i stedet for å gjette.
- **Aldri stille endringer.** Alt som avviker fra streken (økt radius, innsatt mellomrett, flyttet
  ende) rapporteres med sted og årsak.
- **Én angrebar handling.** Hele resultatet, med koblinger, legges inn som én sammenstilling.

## Versjon 1 – én strek blir én sporkjede

### 1. Regelprofil i prosjektet (domain)

Utvid `DesignParameters` i [types.ts](../packages/domain/src/types.ts):

```ts
interface AlignmentRules {
  /** Minste kurveradius, meter. */
  minRadiusM: number;
  /** Minste rettlinje mellom motkurver (kurver med motsatt svingretning), meter. */
  minReverseStraightM: number;
  /** Minste lengde på hvert element (rettlinje eller kurve), meter. */
  minElementLengthM: number;
  /** Største tillatte avvik fra streken før det varsles, meter. */
  maxDeviationM: number;
}
// DesignParameters.alignmentRules?: AlignmentRules
```

- Validering i [validation.ts](../packages/domain/src/validation.ts) (positive, endelige tall).
- Felter i [ProjectSettings.vue](../apps/web/src/components/ProjectSettings.vue), samme mønster som
  kjøretøyet. Endringen går via `designParameters`-patchen, så den kan angres.
- Dokumenter feltet i [filformat.md](filformat.md). Feltet er valgfritt, så ingen migrering trengs.

### 2. Tilpasningsalgoritmen (geometry-ts)

Ny fil `packages/geometry-ts/src/fit.ts`, eksponert som `fitAlignment` i `GeometryEngine`
([geometry-api](../packages/geometry-api/src/index.ts)):

```ts
fitAlignment(input: {
  points: Vec2[];                         // rå strek, verdenskoordinater
  rules: AlignmentRules;
  start?: Pose;                           // låst startpunkt og retning (fra en ledig port)
  end?: Pose;                             // låst sluttpunkt og retning
}): {
  ok: true;
  elements: TrackGeometry[];              // sammenhengende kjede, tangentkontinuerlig
  maxDeviationM: number;
  adjustments: Array<{ at: Vec2; text: string }>; // «radius økt fra 120 til 190 m»
  warnings: Array<{ at: Vec2; text: string }>;    // regler som ikke lot seg oppfylle
} | { ok: false; error: string }
```

Fremgangsmåte, basert på retningsdiagrammet (retning som funksjon av lengde):

1. **Rydd streken.** Fjern doble punkter, sampl på nytt med jevn avstand og glatt lett.
2. **Retningsdiagram.** Regn ut retningen θ(s) langs streken. En rettlinje er en flat bit av θ(s), og
   en sirkelkurve er en skrå bit med helning 1/R. En gyldig kjede med myke overganger er altså en
   sammenhengende, stykkevis lineær θ(s).
3. **Del opp.** Finn bruddpunktene med dynamisk programmering: minst mulig kvadratavvik pluss en
   straff per element, slik at det blir få og rolige elementer. Bitene skal veksle mellom flate
   (rettlinjer) og skrå (kurver).
4. **Bruk reglene.**
   - En kurve skarpere enn minsteradius får minsteradius, og avviket noteres.
   - Mellom kurver med motsatt svingretning settes det inn en rettlinje på minst `minReverseStraightM`.
   - Elementer kortere enn `minElementLengthM` slås sammen med naboen.
5. **Bygg geometrien.** Gå langs kjeden fra startpunktet og lag `LineGeometry` og `ArcGeometry`.
6. **Juster.** Med noen få Gauss–Newton-runder justeres lengder og radier, slik at kjeden ligger nær
   streken og treffer en låst sluttende. Minsteradius holdes som en fast grense. Går det ikke, blir
   det en advarsel, ikke en feil.
7. **Rapport.** Største avvik, alle justeringer og alle regler som ikke lot seg oppfylle.

### 3. Verktøyet og knappen (web)

To veier inn, med samme motor:

- **Magisk blyant-verktøyet** (ny `ToolId` `'rail-pen'`, `apps/web/src/tools/railpen.ts`).
  Du tegner som med frihåndspennen. Når du slipper, vises forslaget som forhåndsvisning:
  - `ghosts` for sporet, røde der en regel ikke er oppfylt,
  - streken som stiplet hjelpelinje,
  - en kort oppsummering ved markøren.

  Enter eller knappen «Bygg spor» legger inn sporet, Esc forkaster, og en ny strek erstatter
  forslaget. Starter eller slutter streken innenfor snap-toleransen fra en ledig port, låses enden
  til porten.

- **«Gjør om til spor»** på en valgt frihåndsskisse, i [SketchPanel.vue](../apps/web/src/components/SketchPanel.vue)
  og egenskapspanelet. Det er akkurat konseptet: tegn fritt i ro og fred, trykk på den magiske knappen
  når du vil. Skissen beholdes, slik at du kan prøve på nytt.

Innlegging: elementene blir en `AssemblyPlan` med koblinger mellom nabobiter, pluss koblinger til
porter i endene. Alt legges inn med `createAssembly` i
[builders.ts](../apps/web/src/commands/builders.ts) som én handling med navnet «Magisk blyant».

Mangler regelprofilen, åpnes prosjektinnstillingene med en forklaring.

### 4. MCP

Nytt verktøy `fit_track_to_sketch` (eller `fit_track_to_points`) i
[tools.ts](../packages/mcp/src/tools.ts), med `dry_run` som bare gir rapporten. Da kan Claude tegne en
grov linje og få et gyldig spor, eller gjøre om en skisse brukeren har tegnet. Dokumenteres i
[mcp.md](mcp.md).

### 5. Tester

- `packages/geometry-ts/tests/fit.test.ts` med kunstige streker der fasiten er kjent:
  - rettlinje–kurve–rettlinje med støy gir riktig radius og bruddpunkter innenfor toleranse,
  - en for skarp strek gir nøyaktig minsteradius og en justering i rapporten,
  - en S-kurve får mellomrett på minst `minReverseStraightM`,
  - låst start og slutt gir nøyaktig posisjon og retning (kobling `ok` i `evaluateConnections`),
  - kjeden har alltid myke overganger (tangentkontinuitet innenfor `TOLERANCES`),
  - samme strek gir samme resultat hver gang.
- Validering av `alignmentRules` i `packages/domain/tests`.
- E2E `tests/e2e/rail-pen.spec.ts`: sett reglene, tegn en strek fra en ledig port, trykk «Bygg spor»,
  sjekk at sporet er koblet og at angre fjerner alt i ett steg.

### Rekkefølge

1. Regelprofil i domain, med validering og innstillinger.
2. `fitAlignment` med enhetstester. Dette er hoveddelen.
3. «Gjør om til spor» på en valgt skisse. Det er den enkleste veien inn i grensesnittet.
4. Magisk blyant-verktøyet med forhåndsvisning.
5. MCP-verktøyet og dokumentasjon.
6. E2E-test.

## Versjon 2 – forgreninger og sporveksler

Implementert:

- En strek som starter eller slutter på siden av et **rett** spor (ikke ved en ledig ende), setter inn
  en sporveksel der. Sporet deles: delen foran vekselen beholder ID-en, delen bak blir et nytt spor
  med samme lag og stil, og eksisterende koblinger i sporets ende flyttes til den nye delen.
- Kjøreretning og side (venstre/høyre) leses fra hvordan streken går ut fra sporet.
- Vekseltype fra TRV-katalogen: radius ≥ minsteradius, vinkel nærmest strekens avgreningsvinkel, og
  ved likhet den slakeste. Har ingen type stor nok radius, brukes den slakeste med varsel.
- Får ikke vekselen plass der streken treffer, flyttes den langs sporet (med merknad).
- En strek mellom to spor gir sporforbindelse med to veksler. Når de avvikende sporene kan stå på
  linje, flyttes vekselen i slutten langs sporet slik at forbindelsen blir ett rett spor.
- Låste spor deles ikke. Når streken slutter på samme spor som den starter, settes bare én veksel inn.

Gjenstår:

- Veksler i kurve (i dag bare på rette spor).
- Regler for avstand mellom veksler og fra veksel til kurve (nye felt i regelprofilen).
- Mulighet til å velge vekseltype selv (overstyre det automatiske valget).
- Streker som krysser hverandre gir forslag om sporkryss.

## Versjon 3 – mer av regelverket

- Overgangskurver (klotoider). Det krever en ny `TrackGeometry`-type og påvirker eksport, mål og
  kontroller.
- Flere parallelle streker blir spor med riktig sporavstand (`offset`). Det er nyttig for
  hensettingsanlegg.
- Sjekk mot soner: sporet holdes utenfor sperresoner, eller det varsles.
- Navngitte regelprofiler (for eksempel hovedspor og hensetting) med kilde oppgitt.

## Åpne spørsmål

- Hvilke regelverdier skal brukes i det første testprosjektet, og hvilken kilde har de?
- Skal en for skarp strek alltid få minsteradius, eller skal programmet heller foreslå en lengre vei
  rundt?
- Hvor stort avvik fra streken er greit før forslaget vises som «langt unna»?

# Claude-kobling (MCP)

RailCAD kan kobles til Claude via MCP (Model Context Protocol), slik at du kan hente frem et kart, markere områder og be Claude bygge i prosjektet du har åpent. Tjenesten kjører **lokalt på din maskin**, uten eksterne avhengigheter, og snakker bare med RailCAD-siden i nettleseren din.

## Oppsett

1. Start RailCAD (`npm run dev`, åpne http://localhost:5173).
2. Registrer tjenesten i Claude Code (én gang), med full sti til denne mappen:

   ```bash
   claude mcp add railcad -- npx tsx /full/sti/til/RailCAD/packages/mcp/src/server.ts
   ```

3. Start en Claude Code-økt. Tjenesten starter da automatisk og velger en tilfeldig **parkode** (6 siffer) og en port (standard 47821, `RAILCAD_MCP_PORT` overstyrer).
4. Be Claude kjøre `railcad_status`: den forteller port og parkode.
5. I RailCAD: **Fil → Koble til Claude (MCP) …**, skriv inn port og parkode, trykk _Koble til_. Statuslinjen viser «Claude ●».

## Slik bruker du det

- Importer et kart (Fil → Importer bakgrunn) eller be Claude hente OpenStreetMap for et område (`import_osm`).
- Tegn **tomt** og **sperrede soner** (fanen Soner), og evt. skisser.
- Snakk med Claude: «bygg tre hensettingsspor i tomten, unngå sperresonene». Claude leser kart, soner og spor (`get_project`, `get_zones`, `list_objects`), ser tegningen (`screenshot`) og bygger (`add_line`, `add_arc`, `add_turnout`, `connect_ports`, `add_zone`, `add_sketch`, `set_style` …).
- **Alt Claude gjør er angrebart** (Ctrl+Z), hvert verktøykall er ett angretrinn, og dialogen viser en logg over kommandoene.
- Bryteren **«Tillat Claude å endre prosjektet»** slår skriving av. Da kan Claude fortsatt lese og se på tegningen.

## Verktøy

| Verktøy                                                                                   | Hva                                             |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `railcad_status`                                                                          | Er appen koblet til? Port og parkode.           |
| `get_project`, `get_zones`, `get_sketches`, `list_objects`, `list_turnout_types`          | Lese prosjektet                                 |
| `screenshot`                                                                              | PNG av tegneflaten (kart, soner, spor, skisser) |
| `add_line`, `add_line_between`, `add_arc`, `add_turnout`, `connect_ports`, `auto_connect` | Bygge spor og veksler                           |
| `add_zone`, `add_sketch`, `set_style`                                                     | Soner, skisser, farge/tykkelse                  |
| `magic_pen_preview`, `magic_pen_build`                                                    | Magisk blyant: grov strek/skisse → gyldig spor  |
| `delete_objects`, `delete_zone`, `delete_sketch`, `undo`, `redo`                          | Fjerne og angre                                 |
| `set_georef`, `import_osm`                                                                | Kartreferanse og OpenStreetMap-bakgrunn         |

Magisk blyant bruker prosjektets regler for linjeføring (Prosjektinnstillinger). Mangler de, feiler verktøyet med beskjed om å be brukeren fylle dem ut – det finnes ingen standardverdier. Se [magisk-blyant.md](magisk-blyant.md).

Koordinater er lokal XY i meter (X øst, Y nord), kurs i grader mot klokka fra +X, og buer har fortegnsradius (positiv = venstre).

## Sikkerhet og personvern

- Koblingen lytter **bare på 127.0.0.1**. Den avviser kall med fremmed `Host`, fremmed `Origin` (kun `http(s)://localhost` og `127.0.0.1` er tillatt) eller feil parkode. Fem feil koder sperrer i ett minutt. Koden holdes bare i minnet i appen og velges på nytt ved hver oppstart.
- `import_osm` er det eneste verktøyet som går ut på nettet: tjenesten henter fra `api.openstreetmap.org`, og **bare utsnittet (bbox) sendes**. Ingen prosjektdata forlater maskinen. Utsnittet er begrenset til ca. 0,02 kvadratgrader.
- Claude kan ikke lese filer på disken eller kjøre kommandoer gjennom denne tjenesten, bare det RailCAD-prosjektet du har åpent.
- Ikke regelverkskontrollert. Veksler er «delvis verifisert», og koordinatsystemene er ikke kontrollert mot Kartverket.

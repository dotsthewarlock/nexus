# N0 source and competitor register — 2026-12-02

Reference assessment only. No new production endpoints, credentials, data acquisition or redistribution commitments. Rights are not legal clearance; source-specific terms and actual access must be verified before future integration.

| Source | Evidence and contract | Disposition / remaining gates |
|---|---|---|
| CBP | https://bwt.cbp.gov/mfaq.html — app refresh is five minutes, underlying measurements can be an hour old; manual/electronic port measurements. Existing JSON in recovered archives. | Retain; existing adapter integrated and fixture-validated; live endpoint and terms review pending. |
| CBSA live and schedule | Existing normalized reports and schedules in all nine archives; separate Canada NEXUS wait not present. | Retain; CSV/HTML fallback and hours-cache correction integrated and fixture-validated. |
| DWT | https://www.dwtunnel.com/?lang=en labels operator lane counts as open and has separate travel time categories. Existing archives contain directional counts and dated reports. | Pure DWT adapter integrated and fixture-validated; raw endpoint execution, rights and exact source timezone pending. No lane-count inference. |
| Ontario 511 | https://511on.ca/developers/doc — key required, 10 requests/60 s. Existing four supplemental feeds; camera API https://511on.ca/help/endpoint/cameras returns ID/source/location/coordinates/direction/views, not a documented image timestamp. https://511on.ca/about/terminology notes varying camera refresh rates. | Metadata-only synthetic capability adapter implemented. No new live calls. Actual local inventory, view reliability, third-party rights and existing approved token scope pending. |
| Ontario 511 terms | https://511on.ca/developers/resources — default Open Government Licence unless otherwise specified; developer agreement includes attribution, usage declaration, downstream parties and disclaimer. | Retain attribution, avoid logo and endorsement; verify intended camera use and provider-specific rights before publication. |
| MDOT RIDE | https://www.michigan.gov/mdot/travel/safety/efforts/its/its-data — real-time signs, parking, work zones and events; MiLogin for Business account required. | Defer. No account, schema, local coverage, permission or rates verified. Public Mi Drive viewer is not API authorization. |
| CBSA historical | https://open.canada.ca/data/en/dataset/000fe5aa-1d77-42d1-bfe7-458c51dacfef (2010-03 to 2025-10); https://open.canada.ca/data/dataset/000fe5aa-1d77-42d1-bfe7-458c51dacfef/resource/2b5853e4-41b4-4858-86dd-38012e30d5b8 dictionary is port, month, fiscal year, percentage met service standard. | Useful for aggregate context only, not time-of-day wait modeling or current Gordie Howe coverage. Earlier files not downloaded; verify their granularity and license separately. |
| CBP historical | https://bwt.cbp.gov/historical — interface available, retrieved generic page does not establish specific port data. | No archive schema/access/rights verified. Defer actual ingestion. |
| xing.report | https://xing.report/ and advertised API https://xing.report/api/now from prior EVAL. | Reference only; no proven independent measurements, endpoint access, schema or reuse license. |
| ECCC alerts | https://eccc-msc.github.io/open-data/licence/readme_en/ (v2.1.1 Aug 2026) attribution required; alerts must retain content and intent. | Optional later advisory integration, not wait source. |
| NWS alerts | https://www.weather.gov/documentation/services-web-alerts supports redistribution; https://www.weather.gov/documentation/services-web-api open-data API with limits. | Optional later advisory integration; no live call. |
| Operator tolls, Gordie Howe cameras, events | Prior discovery only; no new evidence of source rights, coverage or data clocks. | Deferred. |

## Reference products (reuse prior EVAL evidence, no re-scraping)
- Bordify https://play.google.com/store/apps/details?id=mx.monobits.garitas — app-store adoption, category presentation and history; local community scale and accuracy not proven.
- xing.report https://xing.report/ — multi-source architecture and contextual information.
- Border Delays https://borderdelays.com/detroit-windsor — historical trend and freshness presentation; no adopted cutoff.
- BorderWaits https://www.borderwaits.com/ — camera access and discovery.
- BorderCast https://east.bordercast.app/ — compact bidirectional comparison.
- Windsor–Detroit Border Times https://windsordetroitbordertimes.com/ — local context; no proven sufficient community participation.

Benchmark conclusions: keep compact board, add explicit comparable-coverage status, separate retrieval and observation clocks, preserve contextual camera access without autoplay, evaluate freshness offline. No copying of proprietary implementation or artwork. No current competitor UI re-measurement, license permission or accuracy comparison; reuse prior assessment as directional evidence only.

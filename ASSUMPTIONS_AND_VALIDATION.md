# Assumptions and validation

No price, supplier, fee, dose or withdrawal period in the app is presented as real. A new farm starts with **every price missing**, and the budget says totals are understated until they are filled in.

## Technical starting figures: need an expert
These are **my illustrative starting values, not from a cited source**. They appear as "Illustrative, not verified" and can all be edited. Kienyeji figures vary most with strain and scavenging.

| | Chotara | Kienyeji | Broiler | Layers |
|---|---|---|---|---|
| Space per bird (m²) | 0.30 | 0.30 | 0.11 | 0.18 |
| Expected mortality (%) | 8 | 10 | 5 | 7 |
| Feed wasted (%) | 5 | 5 | 5 | 5 |
| Sold for meat (%) | 50 | 50 | 100 | 0 |
| Age at sale (days) | 120 | 150 | 42 | 540 |
| First eggs (days) | 160 | 180 | – | 140 |
| Eggs per 100 hens per day | 45 | 30 | – | 75 |

Feed amounts by age are in the budget's *Birds & feed* tab and in `src/domain/budget.ts`. Also mine: 3% extra chicks, 10% contingency, 3-month reserve, 50 kg bags, 30-egg trays, a mortality alert at 0.5% of birds in a day, a low-feed alert at 5 days, and the difficult/good year percentages.

**To verify:** a veterinarian or livestock officer reviews each figure. Then edit it in the app, enter the source and set its confidence. A line cannot be marked as a supplier quote without a source and date.

## Health: what the app does and does not decide
- It suggests **no** vaccine, medicine, dose, date or withdrawal period. Each comes from what someone types, with its source.
- An empty withdrawal period means *not known* and blocks sales. It never means zero.
- My choices, for a vet to confirm: days start the day after the last dose; eggs laid from the first dose to the end of the period are withheld for good; mixing treated birds into a flock restricts that whole flock.
- It cannot detect a medicine nobody recorded, wrong days copied from a label, or medicated feed that was not entered as a treatment.
- Also mine: calendar reminders 7 days ahead, expiry warnings 30 days ahead, and severe signs shown for 7 days unless a vet's findings are recorded.

## Growth and feed conversion
- The app sets **no** target weights. The one example offered, 1.8–2.2 kg at 6–7 weeks for broilers, is the rough range from the project brief and is labelled as an example.
- A flock is compared with a target only when its hatch date is known and the target covers its age.
- FCR is withheld, with the reason, when: there are not two weighings on different days; birds joined in between; fewer than 10 birds were weighed (unless that is the whole flock); any day has no feed record; the birds were laying; or there was no gain.
- My choices, for a livestock officer to confirm: birds are weighed in the morning before feeding, so feed on the last weighing day is not counted; 10 birds is the minimum sample, which is low for 1,000 birds; birds that left are valued at the average weight for their day; a count correction means the starting count was wrong.
- The feed check is one entry per day. It cannot tell whether that entry was complete.
- A light flock stays in the alerts for 14 days after the weighing.

## How results are defined
| Figure | Definition |
|---|---|
| Live birds | Arrivals + additions + transfers in − deaths − culls − sales − transfers out ± corrections. Checked on every date, not only today. |
| Mortality % | Deaths ÷ birds placed, added or moved in. Culls are separate. |
| Hen-day % | Eggs ÷ live birds on days with an egg record. The screen states which. |
| Liveweight FCR | Feed given ÷ (live weight at the end + weight of birds sold or moved out − live weight at the start) |
| FCR with dead birds' weight added | The same, with the estimated weight of dead and culled birds added to the gain |
| Feed per kg of eggs | Feed given ÷ (eggs collected × average egg weight), using only days with feed, eggs and a known egg weight; at least 7 days. All collected eggs count, also cracked ones |
| Egg weight on a day | On a straight line between two samples of 10 eggs or more; beyond them, the nearest sample for up to 14 days |
| Evenness | Share of birds weighed one by one that are within 10% of the average; 10 birds or more |
| Revenue | Counted when sold, even if unpaid |
| Feed and medicine cost | Counted when used, at average purchase cost |
| Owed to a supplier | Purchases and costs in that supplier's name − payments − deposits used. Entries without a link count if the name is identical |
| Paid in advance, unused | Deposits on an order − money returned − what its deliveries used, earliest due first. Calculated, never stored |
| Next date of a repeating task | The last day it was done + its number of days |
| Received on an order | Deliveries recorded against it, less corrections. Never typed in |
| Operating result | Revenue − running costs. Excludes buildings and equipment; **no depreciation or tax**. |
| Cash | Only money actually received or paid |
| Funding needed | Capital + contingency + pre-opening + first birds + working capital + reserve |
| Forecast | Losses spread evenly, constant laying rate, 365 days. A plan, not a prediction. |
| Budget against actual | Money by payment date, in budget months (365 days ÷ 12, from the start date). Start-up holds capital costs, everything before the start date, and chicks paid for in month 1. The rest is compared for finished months only. Costs not yet paid are not in it |

## Decisions I made that you may want to change
- One flock per house unless the house is set to allow more.
- Selling on credit needs a named buyer.
- Only the owner sees wages, expenses, budget and profit; managers do not.
- Deaths, sales and stock cannot be edited, only corrected with a reason.
- Managers can order, receive and pay for stock, but only the owner sees orders and costs for chicks.
- An order changes no stock, cost or cash. Its items are fixed once it is marked as ordered.
- A delivery charge on an invoice is shared over the goods by cost and becomes part of their cost.
- One payment to a supplier settles the earliest due purchase first.
- A deposit belongs to one order. To use it for another, record it as returned and pay it there.
- A deposit is cash paid out, but not a cost until goods arrive.
- Managers see deposits for stock, not for chicks.
- Workers see tasks for them or their houses; a vet sees only tasks for them. Only the owner can give a task to a named person.
- Photos are reduced to 1600 pixels, which also removes location data. PDFs keep whatever is inside them.
- Anyone who can add a photo can remove their own; the owner and managers can remove any they can see. The file is then gone for good.
- Cracked, dirty and rejected eggs do not enter stock; only the rest can be sold as eggs.
- Selling during a withdrawal period is never allowed, unless the owner changes it in farm settings.
- The app opens in Kiswahili.

## Not verified
- **Kiswahili** was written by me and has not been checked by a fluent speaker.
- Live Supabase beyond the 14 checks of `npm run check:server`, real SMS, and real phones and their cameras. Browser tests used Chromium at phone size; Safari and Firefox were not tested.
- Speed and memory on a low-cost Android phone, and use by a farmer (including the under-60-seconds daily log target).

## Farm map and 3D view
- Until someone saves an arrangement, the site shown is an example and says so. Buildings are drawn, not surveyed.
- House roofs show the group; the edge round a house shows today's worst warning. Reminders such as a missing daily log do not change the colour.
- "No data recorded" means nothing was entered that day. It is never shown as zero.
- Looking back uses only records dated up to that day. Flocks appear in their present house, because earlier house changes are not kept; warnings are shown for today only.
- Inside a house at most 120 birds are drawn, and the screen says how many each stands for. Feeders, drinkers and nests are decoration. Birds per m² needs the recorded floor area.
- Plain Three.js is used instead of React Three Fiber and Drei, for a smaller download.

## Market prices
- The app never supplies a price. Darajani and Mwanakwerekwe are offered as place names only.
- "Checked" means an owner of the farm looked into it. It does not mean official.
- A price is "old" from 14 days. This limit, and the minimum of 3 days with prices for a line, are choices made here, not standards.
- Only the same product, size, unit, kind of sale and place are compared. When several prices were noted on one day, the middle one is used.
- Lines show the past. There is no price forecast.

## Weather
- MET Norway was chosen because its open data (CC BY 4.0) may be used by a business. Open-Meteo's free service is for non-commercial use only. Both checked on their own pages on 2026-12-22.
- Outside the Nordic countries its forecast has a resolution of about 9 km, so it cannot tell one side of a district from the other. It is not the Tanzanian authority's official forecast or warning service.
- The phone contacts MET Norway directly, which its terms allow for low-volume sites. If many farms use the app, the terms require a server in between.
- No heat warnings are given. The specification asks for a reviewed rule set, and there is none yet.

## Voice entry
- Speech becomes text in the browser, not in KukuPro. MDN states that some browsers send the sound to a web service for this, so it needs the internet and consent. No offline speech recognition is included or claimed.
- Whether a phone knows Kiswahili cannot be asked in advance on Android; the app finds out when it tries. Accuracy with Zanzibar speech, wind and noisy birds is **unknown** and must be tried on the farm.
- The app reads figures from the sentence with fixed rules, on the phone. Its words were chosen without a fluent reviewer; ask workers which words they really use.
- "Trei" counts as 30 eggs, and the sum is shown. "Elfu kumi na mbili" is left out because it can mean 12,000 or 10,002.
- A sentence with "hakuna", "si", "au" or similar gives no figures, because those words can turn the meaning around.

## Removed photos
- On a live Supabase project (2026-12-22) a removed photo could still be opened for a moment, from Supabase's file cache. In two measurements it was gone within about 2 seconds, for every login. A `no-store` header did not prevent the caching. People who already opened a photo may of course have kept it.

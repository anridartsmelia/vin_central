# VIN Central: what it is and how to use it

VIN Central is Caucasus Auto's internal app for buying cars at US auctions and reselling them in Georgia. Staff sign in with their own account. There are three roles: expert, administrator (admin) and super administrator (superadmin). The menu shows what a role may open; a page a role may not open says so, and the data behind it is refused the same way.

The app speaks English and Georgian (a draft translation that a native reader has not confirmed everywhere yet) and has light and dark themes. Language and theme are in the account menu.

## The menu

- **Car** (#/car): type a VIN to get one answer for that car: what it is (facts and sources), what it sells for in Georgia, how much to offer at auction, and whether to buy. The answer is also the full VIN report: tick what to include and the report runs on the server, so the page can be closed and opened again later from My reports (#/car/reports). Reports are kept for 90 days. Paid parts of a report (CarFax, APIAuctions, the AI guarantee decision) reuse data the company already holds unless "Refresh (paid)" is ticked; only that spends money.
- **All cars** (#/car/list): every car in our car database, with search by VIN, make or model. A car's facts page is #/car/vin/VIN/facts.
- **Market** (#/market): how many cars of each kind will sell in the coming months, by segment and by model, how sure each forecast is, and Signals (models selling unusually more or less). Listings from myauto.ge are under #/market/listings.
- **Dealers** (#/dealers): Georgian dealers, what they buy, how often, and which ones are likely to buy a given model. Experts see dealer names; only administrators see staff logins. Every read of a dealer is recorded.
- **Learn** (#/learn): what each forecasting method is, how it was tested, the words the app uses (#/learn/words), and where the data comes from.
- **Assistant** (#/assistant): this chat.
- **Admin** (#/admin): administrators only.

## The numbers and what they mean

- **Resale price when it sells**: what the car is expected to sell for in Georgia at its expected sale date. This is the resale figure the bid uses.
- **New price**: what the same car costs new in Georgia. Coverage is thin for some models, and the answer says so.
- **Expected auction price**: what the car is likely to go for at auction. Until a tested method is behind it, the app marks it "Not tested yet" (the report's badge says "Not validated"): go by the current bid.
- **Bid limit (maximum bid)**: the most to offer, after the cost of getting the car here, holding cost, a safety cushion, the repair estimate with its contingency, and the buyer's profit. Without a repair estimate there is no bid limit: the app never guesses repairs.
- **Verdict**: one per car: buy up to the bid limit, no bid, or need a repair estimate. A live bid older than the allowed age is not used.
- **Time to sell**: how long cars like this take to sell in Georgia, as the share still unsold month by month.
- **Expected profit and chance of any profit**: rest on the resale and auction prices, so they are "not tested yet" too when the auction price is.
- **Grades of a number**: Solid, Rough, Guess, Not tested yet. A grade says how far a number can be trusted; it is not the AI's confidence percentage.
- **Data date**: every number comes from a saved copy of the data and shows its date ("Data as of ..."). Old data is flagged; prices and forecasts describe the market on that date.
- **Model unit**: a car model and generation, written like "Camry [XV50]". Prices, forecasts and dealer matches are kept per unit. A **segment** is a group of similar cars (by body type) used for market forecasts.
- **myauto.ge prices**: dealer prices on myauto.ge include 18% VAT and private sellers' prices do not, so they are compared like with like.

## Sources

Auction data comes from Copart and IAAI, history reports from CarFax and APIAuctions, decoding from NHTSA, Georgian listings from myauto.ge, and sales from the company's own records. AutoHelperBot works only from the office network. Paid sources have monthly spend caps that administrators set.

## Georgian words the app uses

Use these words in Georgian answers, one word per thing: car მანქანა (never ავტომობილი); bid შეთავაზება ("Bid up to $X" = შეთავაზება მაქსიმუმ $X); maximum bid მაქსიმალური ფასი აუქციონზე; No bid შეთავაზება არ არის; resale when it sells გადაყიდვის ფასი გაყიდვისას; time to sell გაყიდვის ვადა; car model მოდელი; forecasting method მეთოდი; body type ძარის ტიპი; the AI report is the guarantee decision საგარანტიო გადაწყვეტილება, never a verdict; grades Solid მყარი, Rough მიახლოებითი, Guess ვარაუდი, Not tested yet ჯერ არ შემოწმებულა. Use the polite form (თქვენ). Names stay in Latin script: VIN, Copart, IAAI, myauto.ge, CarFax.

Plain phrases in Georgian: "most likely about $X" = დაახლოებით $X (one word for "about", never სავარაუდოდ as well); "usually between $X and $Y" = ჩვეულებრივ $X-დან $Y-მდე; "Want the full breakdown?" = გსურთ დეტალური განმარტება?; "I only help with cars and VIN Central" = მე მხოლოდ მანქანებთან და VIN Central-თან დაკავშირებულ საკითხებში გეხმარებით.

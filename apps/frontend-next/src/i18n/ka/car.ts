/**
 * Georgian for the Car page in VIN mode (also merged by VIN Oracle).
 * Owner: WP3 (stage B). Created empty by WP1 so the merge in ../index.ts compiles from day one.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Mark every draft a native speaker must confirm with a trailing  // [native]  comment.
 *
 * Terms (spec 8.3, decision D3): "Bid up to" = შეთავაზება მაქსიმუმ, "maximum bid" =
 * მაქსიმალური ფასი აუქციონზე (ფსონი is retired: it reads as a wager), price formula =
 * ფასის ფორმულა, method = მეთოდი (never მოდელი for a forecaster), safety cushion =
 * უსაფრთხოების მარაგი, your profit = თქვენი მოგება, cost of money = ფულის ღირებულება,
 * holding cost = შენახვის ხარჯი, repair contingency = შეკეთების რეზერვი, resale when it
 * sells = გადაყიდვის ფასი გაყიდვისას. No case suffix is glued after a {placeholder}.
 * Every line marked [native] is a draft for the native review (WP11, docs/ka-terms-review.md).
 */
export const CAR: Record<string, string> = {
  // ---- entry (spec 4.1)
  'Should I bid on this car?': 'ღირს თუ არა ამ მანქანაზე შეთავაზება?', // [native]
  'VIN from the auction listing': 'VIN აუქციონის განცხადებიდან', // [native]
  '17 characters, letters and digits.': '17 სიმბოლო, ასოები და ციფრები.', // [native]
  'The VIN is on the Copart or IAAI listing. We look the car up in our car database.':
    'VIN მითითებულია Copart-ის ან IAAI-ის განცხადებაში. მანქანას ჩვენს მანქანების ბაზაში ვეძებთ.', // [native]
  'Repair estimate, $': 'შეკეთების ხარჯის შეფასება, $', // [native]
  'We never guess repairs. No bid without one.':
    'შეკეთების ხარჯს არასდროს ვვარაუდობთ. მის გარეშე შეთავაზება არ იქნება.', // [native]
  'We never guess repairs: the bid comes off it dollar for dollar.':
    'შეკეთების ხარჯს არასდროს ვვარაუდობთ: ის შეთავაზებას დოლარი დოლარზე აკლდება.', // [native]
  'I don’t know the repair cost yet': 'შეკეთების ხარჯი ჯერ არ ვიცი', // [native]
  'Tick it to see the price before repairs instead of a bid.':
    'მონიშნეთ, რომ შეთავაზების ნაცვლად შეკეთებამდე ფასი ნახოთ.', // [native]
  'Try an example:': 'სცადეთ მაგალითი:', // [native]
  '+{n} more': 'კიდევ {n}', // [native]
  'No VIN? Estimate by model': 'VIN არ გაქვთ? შეაფასეთ მოდელით', // [native]
  'Paste the VIN': 'ჩასვით VIN', // [native]
  'Enter your repair estimate': 'შეიყვანეთ შეკეთების ხარჯის შეფასება', // [native]
  'Tap any number to see why': 'შეეხეთ ნებისმიერ რიცხვს, რომ ნახოთ, რატომ', // [native]
  'Paste the VIN first.': 'ჯერ VIN ჩასვით.', // [native]
  'A VIN has 17 characters; this one has {n}.': 'VIN-ს 17 სიმბოლო აქვს; ამას აქვს: {n}.', // [native]

  // ---- the answer page (spec 4.2)
  'the price of this car': 'ამ მანქანის ფასი', // [native]
  'Pricing the car…': 'მანქანას ვაფასებთ…', // [native]
  'Is this right?': 'ეს სწორია?', // [native]
  'Facts and sources': 'ფაქტები და წყაროები',
  'Guarantee decision': 'გარანტიის გადაწყვეტილება',
  'Ask again': 'თავიდან კითხვა', // [native]
  'A new VIN prices another car.': 'ახალი VIN სხვა მანქანას შეაფასებს.', // [native]
  'Not known yet: the bid is before repairs.': 'ჯერ უცნობია: შეთავაზება შეკეთებამდეა.', // [native]
  'We never guess repairs.': 'შეკეთების ხარჯს არასდროს ვვარაუდობთ.', // [native]
  'Where {body} cars are heading': 'საით მიდის ბაზარი, ძარის ტიპი: {body}', // [native]
  'We could not look this VIN up. Enter the car by hand.':
    'ეს VIN ვერ მოვძებნეთ. შეიყვანეთ მანქანის მონაცემები ხელით.', // [native]
  'This VIN is not a passenger car we price.': 'ეს VIN არ არის მსუბუქი მანქანა, რომელსაც ვაფასებთ.', // [native]
  'We do not know the model of this car, so we cannot price it.':
    'ამ მანქანის მოდელი არ ვიცით, ამიტომ ვერ შევაფასებთ.', // [native]
  'Our car database could not be reached live, so the car was read from a saved copy, which may be out of date.':
    'ჩვენს მანქანების ბაზასთან პირდაპირი კავშირი ვერ დამყარდა, ამიტომ მანქანა შენახული ასლიდან წავიკითხეთ, რომელიც შეიძლება მოძველებული იყოს.', // [native]
  'Make, model and year are enough for a price. Anything else you know makes it better.':
    'ფასისთვის საკმარისია მარკა, მოდელი და წელი. ყველაფერი დამატებითი, რაც იცით, ფასს აუმჯობესებს.', // [native]

  // ---- the verdict card
  'Bid up to': 'შეთავაზება მაქსიმუმ', // [native]
  'Bid up to, before repairs': 'შეთავაზება მაქსიმუმ, შეკეთებამდე', // [native]
  'No bid': 'შეთავაზება არ არის', // [native]
  'Enter a repair estimate to get a bid': 'შეთავაზების მისაღებად შეიყვანეთ შეკეთების ხარჯი', // [native]
  'No bid makes money on this car': 'ამ მანქანაზე არცერთი შეთავაზება მოგებას არ მოიტანს', // [native]
  'This car could not be priced': 'ეს მანქანა ვერ შეფასდა', // [native]
  'English': 'ინგლისურად', // [native]
  'Why {level}? The reasons and the rule': 'რატომ ეს დონე ({level})? მიზეზები და წესი', // [native]
  'How this bid is built': 'როგორ აიგო ეს შეთავაზება', // [native]
  'Bidding stands at {c}.': 'ვაჭრობა ახლა არის: {c}.', // [native]
  'Room left': 'დარჩენილი სივრცე', // [native]
  'Priced. Bid up to {v}, {level}.': 'შეფასდა. შეთავაზება მაქსიმუმ: {v}, {level}.', // [native]
  'Priced. Bid up to {v} before repairs.': 'შეფასდა. შეთავაზება მაქსიმუმ, შეკეთებამდე: {v}.', // [native]
  'Priced. Enter a repair estimate to get a bid.': 'შეფასდა. შეთავაზებისთვის შეიყვანეთ შეკეთების ხარჯი.', // [native]
  'Priced. No bid for this car.': 'შეფასდა. ამ მანქანაზე შეთავაზება არ არის.', // [native]
  'Press Enter to get the bid.': 'შეთავაზების მისაღებად დააჭირეთ Enter-ს.', // [native]
  'I don’t know yet - show the price before repairs': 'ჯერ არ ვიცი - მაჩვენე ფასი შეკეთებამდე', // [native]
  'Outside the price formula’s coverage': 'ფასის ფორმულის დაფარვის მიღმა', // [native]
  'The price formula would give no number for this car ({code}). The figures here come from our own methods, which price it anyway.':
    'ფასის ფორმულა ამ მანქანისთვის რიცხვს არ იძლევა (კოდი: {code}). აქ ნაჩვენები რიცხვები ჩვენი საკუთარი მეთოდებისაა, რომლებიც მას მაინც აფასებს.', // [native]
  'Price formula notes': 'ფასის ფორმულის შენიშვნები', // [native]
  'Some methods are still being fitted after a restart. Their figures may be missing; ask again in a few minutes.':
    'გადატვირთვის შემდეგ ზოგი მეთოდი ჯერ კიდევ მზადდება. მათი რიცხვები შეიძლება აკლდეს; რამდენიმე წუთში თავიდან იკითხეთ.', // [native]

  // ---- rows
  'Resale when it sells': 'გადაყიდვის ფასი გაყიდვისას', // [native]
  '8 in 10: {lo} - {hi} · around {date}': '10-დან 8: {lo} - {hi} · დაახლოებით {date}', // [native]
  'not estimated': 'არ არის შეფასებული', // [native]
  'average for the cars that sell, once on the lot': 'გაყიდული მანქანების საშუალო, მოედანზე გამოტანის შემდეგ', // [native]
  '{n} in 100 cars like this never sell': 'ასეთი მანქანების 100-დან {n} ვერასდროს იყიდება', // [native]
  'Profit at the expected auction price': 'მოგება აუქციონის მოსალოდნელ ფასად ყიდვისას', // [native]
  '{n} in 100 chance of any profit': 'რაიმე მოგების შანსი: 100-დან {n}', // [native]
  'Chance of profit: not given - this deal is rough': 'მოგების შანსი: არ ვაჩვენებთ - გარიგება მიახლოებითია', // [native]
  'Chance of profit: not given - the auction price is not tested yet':
    'მოგების შანსი: არ ვაჩვენებთ - აუქციონის ფასი ჯერ არ შემოწმებულა', // [native]
  'How the bid is built': 'როგორ აიგება შეთავაზება', // [native]
  'resale, costs, your profit and the safety cushion': 'გადაყიდვა, ხარჯები, თქვენი მოგება და უსაფრთხოების მარაგი', // [native]
  'Is this the right car?': 'ეს სწორი მანქანაა?', // [native]
  '{a} facts from the auction listing, {b} filled in by us': 'აუქციონის განცხადებიდან ფაქტები: {a}; ჩვენ შევავსეთ: {b}', // [native]
  'Your settings: profit {m} · repair contingency {c} · safety cushion {k}':
    'თქვენი პარამეტრები: მოგება {m} · შეკეთების რეზერვი {c} · უსაფრთხოების მარაგი {k}', // [native]
  'Edit': 'შეცვლა', // [native]
  'New price in Georgia': 'ახალი მანქანის ფასი საქართველოში', // [native]
  '{level} - estimated from other models. Make: {make}': '{level} - შეფასებულია სხვა მოდელებით. მარკა: {make}', // [native]
  'No new car among the {n} listings of this model': 'ამ მოდელის განცხადებებში ({n}) ახალი მანქანა არ არის', // [native]
  'Estimated beyond the cars we have seen listed': 'შეფასებულია იმ მანქანების მიღმა, რაც განცხადებებში გვინახავს', // [native]
  'plug-in hybrid': 'დატენვადი ჰიბრიდი', // [native] fuel (shared/auction.ts fuelKey)
  'Auction price': 'აუქციონის ფასი', // [native]
  'Not tested yet - go by the current bid': 'ჯერ არ შემოწმებულა - იხელმძღვანელეთ მიმდინარე შეთავაზებით', // [native]
  'Sale is over - no live bid': 'აუქციონი დასრულდა - მიმდინარე შეთავაზება არ არის',
  'Compare every method': 'ყველა მეთოდის შედარება', // [native]
  'Priced {d} · company sales to {s}': 'შეფასდა: {d} · კომპანიის გაყიდვები, ბოლო თარიღი: {s}', // [native]
  'Copy link to this car': 'ამ მანქანის ბმულის კოპირება', // [native]
  'Copied.': 'დაკოპირდა.', // [native]
  'Could not copy: copy the address bar instead.': 'ვერ დაკოპირდა: დააკოპირეთ მისამართის ზოლი.', // [native]
  'On average {m} once it is on the lot, counting only the cars that do sell (about {d} days).': 'მოედანზე გამოტანის შემდეგ საშუალოდ: {m}, მხოლოდ გაყიდული მანქანების მიხედვით (დაახლოებით {d} დღე).', // [native]
  'No time-to-sell estimate for this model.': 'ამ მოდელისთვის გაყიდვის ვადის შეფასება არ არის.', // [native]
  'This model is not in our model list, so there is no time-to-sell history for it.':
    'ეს მოდელი ჩვენს მოდელების სიაში არ არის, ამიტომ მისი გაყიდვის ვადის ისტორია არ გვაქვს.', // [native]

  // ---- verdict reasons (words.ts REASON_TEMPLATE)
  'It should resell for about {v} when it sells, around {date}.':
    'გაყიდვისას, დაახლოებით {date}, ფასი იქნება დაახლოებით {v}.', // [native]
  'Every $1 of repair comes off this. Repairs over {r} make it a loss.':
    'შეკეთების ყოველი $1 ამას აკლდება. შეკეთება, რომელიც აღემატება ზღვარს ({r}), ზარალს ნიშნავს.', // [native]
  'Every $1 of repair comes off this.': 'შეკეთების ყოველი $1 ამას აკლდება.', // [native]
  'Before repairs the most you could bid is {v}.': 'შეკეთებამდე მაქსიმალური შეთავაზება: {v}.', // [native]
  'We never guess repairs: the bid comes off your estimate dollar for dollar.':
    'შეკეთების ხარჯს არასდროს ვვარაუდობთ: თქვენი შეფასება შეთავაზებას დოლარი დოლარზე აკლდება.', // [native]
  'Before repairs the most you could bid is {v}, and your repair estimate is {r}.':
    'შეკეთებამდე მაქსიმალური შეთავაზება: {v}; თქვენი შეკეთების შეფასება: {r}.', // [native]
  'The resale price could not be worked out for this car, so there is no bid.':
    'ამ მანქანის გადაყიდვის ფასი ვერ გამოვთვალეთ, ამიტომ შეთავაზება არ არის.', // [native]
  'This is rough: it rests on {why}.': 'ეს მიახლოებითია, რადგან ეყრდნობა: {why}.', // [native]
  'The cost of money while it sells is not estimated, so the bid is optimistic.':
    'ფულის ღირებულება გაყიდვამდე არ არის შეფასებული, ამიტომ შეთავაზება ოპტიმისტურია.', // [native]
  'Bidding is already at {a}, above this limit.': 'ვაჭრობის ახლანდელი დონე: {a}, ამ ზღვარზე მაღლა.', // [native]
  'Bidding is at {a} so far, below this limit.': 'ვაჭრობის ახლანდელი დონე: {a}, ამ ზღვარზე დაბლა.', // [native]
  'It sold at {a}, above this limit.': 'გაყიდვის ფასი: {a}, ამ ზღვარზე მაღლა.', // [native]
  'It sold at {a}, below this limit.': 'გაყიდვის ფასი: {a}, ამ ზღვარზე დაბლა.', // [native]
  'It sold at {c}.': 'გაყიდვის ფასი: {c}.', // [native]
  'The cost of getting it here is a placeholder (22% of resale), not past shipments.':
    'აქ ჩამოტანის ხარჯი დროებითი შეფასებაა (გადაყიდვის 22%) და არა წარსული გადაზიდვები.', // [native]
  'a model the price formula does not know': 'მოდელი, რომელიც ფასის ფორმულამ არ იცის', // [native]
  'No source gives this car’s fuel, so we took it as {value}.':
    'საწვავის ტიპს არცერთი წყარო არ უთითებს, ამიტომ ავიღეთ: {value}.', // [native]
  'The odometer shows a blank, not a reading, so the car is priced with its mileage unknown.':
    'ოდომეტრზე ჩვენება არ არის, ამიტომ მანქანა უცნობი გარბენით შეფასდა.', // [native]

  // ---- facts (spec 4.8)
  'Make and model': 'მარკა და მოდელი', // [native]
  'Generation': 'თაობა', // [native]
  'Model year': 'გამოშვების წელი', // [native]
  'Mileage': 'გარბენი', // [native]
  'Damage': 'დაზიანება', // [native]
  'Title': 'ტიტული', // [native]
  'Auction yard': 'აუქციონის მოედანი', // [native]
  'Fuel': 'საწვავი', // [native]
  'Drive': 'წამყვანი თვლები', // [native]
  'Body type': 'ძარის ტიპი',
  'Gearbox': 'გადაცემათა კოლოფი', // [native]
  'Engine, litres': 'ძრავი, ლიტრი', // [native]
  'Cylinders': 'ცილინდრები', // [native]
  'Copart’s retail estimate': 'Copart-ის საცალო შეფასება', // [native]
  'Auction date': 'აუქციონის თარიღი', // [native]
  '{a} facts from the auction listing, {b} filled in by us, {c} you entered.':
    'აუქციონის განცხადებიდან ფაქტები: {a}; ჩვენ შევავსეთ: {b}; თქვენ შეიყვანეთ: {c}.', // [native]
  '{source}: “{original}”': '{source}: „{original}“', // [native]
  'How we filled it in': 'როგორ შევავსეთ', // [native]
  'Correct something': 'რაღაცის შესწორება', // [native]
  'Anything entered here wins over what the auction feed says. Leave a box empty to keep the recorded value.':
    'აქ შეყვანილი ყველაფერი აუქციონის მონაცემებს ანაცვლებს. ჩაწერილი მნიშვნელობის შესანარჩუნებლად ველი ცარიელი დატოვეთ.', // [native]
  'Price it with these': 'შეფასება ამ მონაცემებით', // [native] matches 'Price it' = შეფასება (WP11)
  'Make': 'მარკა', // [native]
  'As the auction writes it, e.g. TOYOTA.': 'როგორც აუქციონზე წერია, მაგ. TOYOTA.', // [native]
  'Model': 'მოდელი', // [native]
  'e.g. Camry.': 'მაგ. Camry.', // [native]
  'Four digits.': 'ოთხი ციფრი.', // [native]
  'Mileage, in km': 'გარბენი, კმ-ში', // [native]
  'Kilometres, not miles.': 'კილომეტრებში და არა მილებში.', // [native]
  'The auction’s wording, e.g. FRONT END.': 'აუქციონის ფორმულირებით, მაგ. FRONT END.', // [native]
  'Title document': 'ტიტულის დოკუმენტი', // [native]
  'The auction’s wording, e.g. SALVAGE CERTIFICATE.': 'აუქციონის ფორმულირებით, მაგ. SALVAGE CERTIFICATE.', // [native]
  'Copart’s retail estimate, $': 'Copart-ის საცალო შეფასება, $', // [native]
  'Only if the listing shows one.': 'მხოლოდ თუ განცხადებაში მითითებულია.', // [native]

  // ---- number sheets (numbers.tsx)
  'This model is not in our model list, so it is priced from its make and age.':
    'ეს მოდელი ჩვენს მოდელების სიაში არ არის, ამიტომ ფასი მარკითა და ასაკით არის გამოთვლილი.', // [native]
  'The company has never sold this model, so this price is borrowed from other models.':
    'კომპანიას ეს მოდელი არასდროს გაუყიდია, ამიტომ ფასი სხვა მოდელებიდან არის ნასესხები.', // [native]
  'Only {n} company sales of this model to learn from.': 'ამ მოდელის კომპანიის გაყიდვები, რომლებზეც ვსწავლობთ: მხოლოდ {n}.', // [native]
  'Outside the price formula’s coverage ({code}): the price formula would give no number for this car. Our own methods price it anyway.':
    'ფასის ფორმულის დაფარვის მიღმა (კოდი: {code}): ფასის ფორმულა ამ მანქანისთვის რიცხვს არ იძლევა. ჩვენი საკუთარი მეთოდები მას მაინც აფასებს.', // [native]
  'Price formula note: {text}': 'ფასის ფორმულის შენიშვნა: {text}', // [native]
  'Provisional test on {n} bids read while their sale was running: typical miss {m}; its 8-in-10 range caught {c} in 100.':
    'წინასწარი ტესტი შეთავაზებებზე, რომლებიც მიმდინარე ვაჭრობისას წავიკითხეთ (რაოდენობა: {n}): ტიპური აცდენა {m}; 10-დან 8-ის დიაპაზონმა 100-დან დაიჭირა {c}.', // [native]
  'Tested on {n} {what}: typical miss {m}; its 8-in-10 range caught {c} in 100 (it should catch 80).':
    'შემოწმებულია (რაოდენობა: {n}; {what}): ტიპური აცდენა {m}; 10-დან 8-ის დიაპაზონმა 100-დან დაიჭირა {c} (უნდა დაეჭირა 80).', // [native]
  'forecasts of cars that already sold': 'უკვე გაყიდული მანქანების პროგნოზები', // [native]
  'listings it had not seen': 'განცხადებები, რომლებიც არ უნახავს', // [native]
  '8 in 10 similar cars sold between {a} and {b}. 9 in 10: {c} - {d}. Half: {e} - {f}.':
    'მსგავსი მანქანების 10-დან 8 გაიყიდა ფასად {a} - {b}. 10-დან 9: {c} - {d}. ნახევარი: {e} - {f}.', // [native]
  'What it should fetch in Rustavi when it sells, around {date} - the figure the bid uses - {level}':
    'რა ღირს რუსთავში გაყიდვისას, დაახლოებით {date} - ამ რიცხვს იყენებს შეთავაზება - {level}', // [native]
  'What a car like this should fetch in Rustavi on {date}, when it is expected to sell: {days} days after today, because this car has no auction still ahead.':
    'რა ღირს ასეთი მანქანა რუსთავში, თარიღი: {date}, როცა მისი გაყიდვაა მოსალოდნელი: დღეიდან {days} დღეში, რადგან ამ მანქანას წინ აუქციონი აღარ აქვს.', // [native]
  'What a car like this should fetch in Rustavi on {date}, when it is expected to sell: {days} days after its auction on {auction}.':
    'რა ღირს ასეთი მანქანა რუსთავში, თარიღი: {date}, როცა მისი გაყიდვაა მოსალოდნელი: აუქციონიდან ({auction}) {days} დღის შემდეგ.', // [native]
  'The resale at the expected sale date is not available for this car.':
    'ამ მანქანისთვის გადაყიდვის ფასი მოსალოდნელი გაყიდვის თარიღზე ხელმისაწვდომი არ არის.', // [native]
  'Why this date: you pay at the auction and the money comes back when the car sells. {days} days is the middle auction-to-sale time of the {n} cars the company sold in the 12 months to {end}.':
    'რატომ ეს თარიღი: იხდით აუქციონზე, ფული კი მანქანის გაყიდვისას ბრუნდება. {days} დღე არის აუქციონიდან გაყიდვამდე შუა დრო იმ მანქანებისთვის, რომლებიც კომპანიამ ბოლო 12 თვეში გაყიდა (ბოლო თარიღი: {end}; რაოდენობა: {n}).', // [native]
  'If it were sold today: about {v}. That is not what you will get.':
    'დღეს რომ გაიყიდოს: დაახლოებით {v}. ეს ის ფასი არ არის, რასაც მიიღებთ.', // [native]
  'On arrival in Rustavi, {date}: about {v}, for information only.':
    'რუსთავში ჩამოსვლისას, {date}: დაახლოებით {v}, მხოლოდ ინფორმაციისთვის.', // [native]
  'Company sales in Rustavi, {a} to {b}: {n} sales; {u} of this model.':
    'კომპანიის გაყიდვები რუსთავში, {a} - {b}: სულ {n}; ამ მოდელის: {u}.', // [native]
  'The price formula’s own figure': 'ფასის ფორმულის საკუთარი რიცხვი', // [native]
  'The price formula alone says {v} at 6 months ({date}). It is shown beside ours; the bid does not use it.':
    'მხოლოდ ფასის ფორმულა 6 თვეში ({date}) იძლევა: {v}. ის ჩვენს ფასთან ერთად ჩანს; შეთავაზება მას არ იყენებს.', // [native]
  'The price formula gives no number for this car ({code}). Ours prices it anyway.':
    'ფასის ფორმულა ამ მანქანისთვის რიცხვს არ იძლევა (კოდი: {code}). ჩვენი მეთოდები მას მაინც აფასებს.', // [native]
  'What it would fetch the day it lands in Rustavi - for information only':
    'რა ეღირებოდა რუსთავში ჩამოსვლის დღეს - მხოლოდ ინფორმაციისთვის', // [native]
  'Resale on arrival': 'გადაყიდვის ფასი ჩამოსვლისას', // [native]
  'What a car like this would fetch in Rustavi on {date}, the day it lands ({days} days after the auction).':
    'რა ეღირებოდა ასეთ მანქანას რუსთავში ჩამოსვლის დღეს, თარიღი: {date} (აუქციონიდან {days} დღის შემდეგ).', // [native]
  'The arrival date is not known for this car.': 'ამ მანქანის ჩამოსვლის თარიღი უცნობია.', // [native]
  'For information only. The car sells about {days} days after its auction, so the bid uses the resale then: {v}.':
    'მხოლოდ ინფორმაციისთვის. მანქანა აუქციონიდან დაახლოებით {days} დღეში იყიდება, ამიტომ შეთავაზება მაშინდელ ფასს იყენებს: {v}.', // [native]
  'What it would fetch if it were sold today - not what you will get':
    'რა ეღირებოდა დღეს რომ გაიყიდოს - ეს ის არ არის, რასაც მიიღებთ', // [native]
  'If sold today': 'დღეს რომ გაიყიდოს', // [native]
  'What a car like this would fetch in Rustavi if it were on sale today.':
    'რა ეღირებოდა ასეთ მანქანას რუსთავში, დღეს რომ იყიდებოდეს.', // [native]
  'You cannot sell it today: it has to be shipped, repaired and listed first. The bid uses the resale when it is expected to sell.':
    'დღეს მას ვერ გაყიდით: ჯერ უნდა ჩამოიტანოთ, შეაკეთოთ და გაყიდვაში გაიტანოთ. შეთავაზება იყენებს ფასს მოსალოდნელი გაყიდვისას.', // [native]
  'Shipping, customs and fees to get it to Rustavi, without the auction price':
    'ტრანსპორტირება, განბაჟება და მოსაკრებლები რუსთავამდე, აუქციონის ფასის გარეშე', // [native]
  'Cost of getting it here': 'აქ ჩამოტანის ხარჯი',
  'We have no shipment records for this model, so it is a placeholder: 22% of the resale.':
    'ამ მოდელის გადაზიდვის ჩანაწერები არ გვაქვს, ამიტომ ეს დროებითი შეფასებაა: გადაყიდვის 22%.', // [native]
  'The middle of {n} past shipments of this model to every destination (too few were bound for Georgia): total landed cost minus the auction price.':
    'ამ მოდელის წარსული გადაზიდვების შუა მნიშვნელობა ყველა მიმართულებით (საქართველოსკენ ძალიან ცოტა იყო; რაოდენობა: {n}): ჩამოტანის მთლიან ხარჯს გამოკლებული აუქციონის ფასი.', // [native]
  'The middle of {n} past shipments of this model bound for Georgia: total landed cost minus the auction price.':
    'ამ მოდელის საქართველოსკენ წარსული გადაზიდვების შუა მნიშვნელობა (რაოდენობა: {n}): ჩამოტანის მთლიან ხარჯს გამოკლებული აუქციონის ფასი.', // [native]
  'A placeholder, not past shipments: the bid is rough.': 'დროებითი შეფასება და არა წარსული გადაზიდვები: შეთავაზება მიახლოებითია.', // [native]
  'Held back on top of your repair estimate, because repairs run over':
    'გადადებულია თქვენი შეკეთების შეფასების ზემოთ, რადგან შეკეთება ხშირად ძვირდება', // [native]
  'Repair contingency': 'შეკეთების რეზერვი', // [native]
  '{v} on top of your repair estimate. It is the price formula’s working assumption; change it in the bid’s settings.':
    'თქვენი შეკეთების შეფასების ზემოთ: {v}. ეს ფასის ფორმულის სამუშაო დაშვებაა; შეცვალეთ შეთავაზების პარამეტრებში.', // [native]
  'The profit you want to keep, as a share of the resale': 'მოგება, რომლის შენარჩუნებაც გსურთ, გადაყიდვის წილად', // [native]
  'Your profit': 'თქვენი მოგება', // [native]
  '{p} of the resale when it sells. An assumption you set: the price formula gives no value, and the company’s realised gross margin is a median 30.3% before repair.':
    'გადაყიდვის ფასის წილი გაყიდვისას: {p}. ეს თქვენი დაშვებაა: ფასის ფორმულა მნიშვნელობას არ იძლევა, კომპანიის რეალური მთლიანი მარჟის მედიანა კი შეკეთებამდე 30.3%-ია.', // [native]
  'Held back in case the car sells low': 'გადადებულია იმ შემთხვევისთვის, თუ მანქანა იაფად გაიყიდა', // [native]
  'Safety cushion': 'უსაფრთხოების მარაგი', // [native]
  '{k} of the gap between the likely resale ({c}) and its low end ({q}): held back in case it sells low.':
    'სავარაუდო გადაყიდვის ფასსა ({c}) და მის ქვედა ზღვარს ({q}) შორის სხვაობის წილი: {k}. გადადებულია, თუ იაფად გაიყიდა.', // [native]
  'The low end is the price that 1 in 4 similar cars sold below. 100% is the price formula’s default.':
    'ქვედა ზღვარი არის ფასი, რომელზე დაბლაც მსგავსი მანქანების 4-დან 1 გაიყიდა. 100% ფასის ფორმულის ნაგულისხმევი მნიშვნელობაა.', // [native]
  'The cost of the money tied up from the auction to the sale - shown beside the bid, not taken off it':
    'აუქციონიდან გაყიდვამდე ჩადებული ფულის ღირებულება - შეთავაზებასთან ერთად ჩანს და მას არ აკლდება', // [native]
  'Holding cost': 'შენახვის ხარჯი', // [native]
  '{r} a year on the resale for {m}, from the auction to the sale.':
    'წელიწადში {r} გადაყიდვის ფასზე, ვადა: {m}, აუქციონიდან გაყიდვამდე.', // [native]
  'No holding time is known for this car, so the cost of money is not estimated.':
    'ამ მანქანის შენახვის დრო უცნობია, ამიტომ ფულის ღირებულება არ არის შეფასებული.', // [native]
  'Your settings take it off the bid.': 'თქვენი პარამეტრებით ის შეთავაზებას აკლდება.', // [native]
  'It is shown beside the bid and not taken off it, as in the price formula. Take it into account yourself.':
    'ის შეთავაზებასთან ერთად ჩანს და მას არ აკლდება, როგორც ფასის ფორმულაში. გაითვალისწინეთ თავად.', // [native]
  'The rate is an assumption with no cited source.': 'განაკვეთი დაშვებაა, წყაროს მითითების გარეშე.', // [native]
  'middle of {n} past shipments': 'წარსული გადაზიდვების შუა მნიშვნელობა (რაოდენობა: {n})', // [native]
  'a placeholder: 22% of resale': 'დროებითი შეფასება: გადაყიდვის 22%', // [native]
  'Repairs (your estimate)': 'შეკეთება (თქვენი შეფასება)', // [native]
  'Cost of money while it sells': 'ფულის ღირებულება გაყიდვამდე', // [native]
  'Your profit, {p}': 'თქვენი მოგება, {p}', // [native]
  'Before repairs': 'შეკეთებამდე', // [native]
  'Shown beside the bid, not taken off it': 'ჩანს შეთავაზებასთან ერთად, მას არ აკლდება', // [native]
  '{r} a year for {m}, auction to sale': 'წელიწადში {r}, ვადა: {m}, აუქციონიდან გაყიდვამდე', // [native]
  'The most to pay at the auction and still keep your profit - {level}':
    'მაქსიმუმი, რისი გადახდაც აუქციონზე შეიძლება მოგების შენარჩუნებით - {level}', // [native]
  'Rough: rests on {why}.': 'მიახლოებითი, რადგან ეყრდნობა: {why}.', // [native]
  'The cost of money is not estimated, so the bid is optimistic.':
    'ფულის ღირებულება არ არის შეფასებული, ამიტომ შეთავაზება ოპტიმისტურია.', // [native]
  'The cost of getting it here is a placeholder, so the bid is rough.':
    'აქ ჩამოტანის ხარჯი დროებითი შეფასებაა, ამიტომ შეთავაზება მიახლოებითია.', // [native]
  'Bid before repairs': 'შეთავაზება შეკეთებამდე', // [native]
  'The most you can pay at the auction and still keep your {p} profit, if repairs cost {r}.':
    'მაქსიმუმი, რისი გადახდაც აუქციონზე შეგიძლიათ ისე, რომ შეინარჩუნოთ მოგება ({p}), თუ შეკეთება ღირს {r}.', // [native]
  'The most you could pay before repairs. Every $1 of repair comes off it.':
    'მაქსიმუმი, რისი გადახდაც შეკეთებამდე შეგიძლიათ. შეკეთების ყოველი $1 ამას აკლდება.', // [native]
  'There is no bid until you enter a repair estimate: we never guess repairs.':
    'შეკეთების შეფასების შეყვანამდე შეთავაზება არ არის: შეკეთების ხარჯს არასდროს ვვარაუდობთ.', // [native]
  'No bid makes money on this car: the costs are more than it should resell for.':
    'ამ მანქანაზე არცერთი შეთავაზება მოგებას არ მოიტანს: ხარჯები მის გადაყიდვის ფასს აღემატება.', // [native]
  'There is no bid because the resale price could not be worked out.':
    'შეთავაზება არ არის, რადგან გადაყიდვის ფასი ვერ გამოვთვალეთ.', // [native]
  'It starts from what the car should fetch when it is expected to sell, because that is when the money comes back.':
    'ის იწყება ფასით, რაც მანქანას მოსალოდნელი გაყიდვისას ეღირება, რადგან ფული სწორედ მაშინ ბრუნდება.', // [native]
  'The bid takes the weakest of its parts: the resale, the cost of getting it here and the deal’s inputs.':
    'შეთავაზება იღებს თავისი ნაწილებიდან ყველაზე სუსტის დონეს: გადაყიდვა, აქ ჩამოტანის ხარჯი და გარიგების მონაცემები.', // [native]
  'Company sales in Rustavi to {d}; {n} shipment records.': 'კომპანიის გაყიდვები რუსთავში, ბოლო თარიღი: {d}; გადაზიდვის ჩანაწერები: {n}.', // [native]
  'How far the bidding can still rise before it passes your maximum bid':
    'რამდენით შეიძლება კიდევ გაიზარდოს ვაჭრობა, სანამ თქვენს მაქსიმალურ ფასს აუქციონზე გადააჭარბებს', // [native]
  'Your maximum bid ({m}) minus where the bidding stands now ({c}).':
    'თქვენი მაქსიმალური ფასი აუქციონზე ({m}) გამოკლებული ვაჭრობის ახლანდელი დონე ({c}).', // [native]
  'Bidding stands at': 'ვაჭრობის ახლანდელი დონე', // [native]
  'How many in 100 simulated sales make any profit at the expected auction price':
    '100 სიმულირებული გაყიდვიდან რამდენი მოიტანს რაიმე მოგებას აუქციონის მოსალოდნელ ფასად', // [native]
  'Chance of any profit': 'რაიმე მოგების შანსი',
  'Of {n} simulated sales, the share that make any money if the car is bought at the expected auction price.':
    'სიმულირებული გაყიდვების ({n}) წილი, რომელიც რაიმე მოგებას მოიტანს, თუ მანქანა აუქციონის მოსალოდნელ ფასად იყიდება.', // [native]
  'The resale and auction prices are drawn as if independent. A better car costs more and sells for more, so the real spread is narrower.':
    'გადაყიდვისა და აუქციონის ფასები ისე ითვლება, თითქოს ერთმანეთზე არ იყოს დამოკიდებული. უკეთესი მანქანა უფრო ძვირი ღირს და უფრო ძვირად იყიდება, ამიტომ რეალური გაფანტვა უფრო ვიწროა.', // [native]
  'its price after the sale, which is known': 'მისი ფასი გაყიდვის შემდეგ, რომელიც ცნობილია', // [native]
  'at least the live bid already seen': 'არანაკლებ უკვე ნანახი მიმდინარე შეთავაზებისა', // [native]
  'at least the bid read after the sale': 'არანაკლებ გაყიდვის შემდეგ წაკითხული შეთავაზებისა', // [native]
  'at least the bid already seen': 'არანაკლებ უკვე ნანახი შეთავაზებისა', // [native]
  'the expected auction price': 'აუქციონის მოსალოდნელი ფასი', // [native]
  'the middle of {n} simulated sales, so the lines do not add up exactly':
    'სიმულირებული გაყიდვების შუა მნიშვნელობა (რაოდენობა: {n}), ამიტომ ხაზები ზუსტად არ იკრიბება', // [native]
  'Typical profit': 'ტიპური მოგება', // [native]
  '{n} in 100 that it makes any profit.': '100-დან {n}, რომ რაიმე მოგებას მოიტანს.', // [native]
  'Chance of profit: not given - this deal is rough.': 'მოგების შანსი: არ ვაჩვენებთ - გარიგება მიახლოებითია.', // [native]
  'Chance of profit: not given - the auction price is not tested yet.':
    'მოგების შანსი: არ ვაჩვენებთ - აუქციონის ფასი ჯერ არ შემოწმებულა.', // [native]
  'Average profit: {v}.': 'საშუალო მოგება: {v}.', // [native]
  'After the holding cost': 'შენახვის ხარჯის შემდეგ', // [native]
  'Take off the holding cost of {h} (not in the bid) and the typical profit is {v}.':
    'შენახვის ხარჯის ({h}, შეთავაზებაში არ შედის) გამოკლების შემდეგ ტიპური მოგება: {v}.', // [native]
  'The holding cost is not estimated - the profit is optimistic.':
    'შენახვის ხარჯი არ არის შეფასებული - მოგება ოპტიმისტურია.', // [native]
  'What is typically left if it is bought at the expected auction price, shipped, repaired and sold when it is expected to sell.':
    'რა რჩება ჩვეულებრივ, თუ მანქანას აუქციონის მოსალოდნელ ფასად იყიდით, ჩამოიტანთ, შეაკეთებთ და მოსალოდნელ დროს გაყიდით.', // [native]
  'What is typically left before repairs if it is bought at the expected auction price. Repairs come off this.':
    'რა რჩება ჩვეულებრივ შეკეთებამდე, თუ მანქანას აუქციონის მოსალოდნელ ფასად იყიდით. შეკეთება ამას აკლდება.', // [native]
  'The auction price forecast is not tested yet.': 'აუქციონის ფასის პროგნოზი ჯერ არ შემოწმებულა.', // [native]
  'What is typically left if it is bought at the expected auction price - {level}':
    'რა რჩება ჩვეულებრივ, თუ აუქციონის მოსალოდნელ ფასად იყიდით - {level}', // [native]
  'The same model new in Georgia, from a private seller - {level}':
    'იგივე მოდელი ახალი საქართველოში, კერძო გამყიდველისგან - {level}', // [native]
  'Estimated from other models: we have no new listings of this model to compare with. Make: {make}.':
    'შეფასებულია სხვა მოდელებით: ამ მოდელის ახალი განცხადებები შესადარებლად არ გვაქვს. მარკა: {make}.', // [native]
  'That is wide because so few listings are new: {n} were tested at 0 km.':
    'დიაპაზონი ფართოა, რადგან ახალი განცხადებები ძალიან ცოტაა: 0 კმ-ზე შემოწმდა {n}.', // [native]
  'The same model at 0 km, model year {y}, customs cleared, from a private seller (no VAT).':
    'იგივე მოდელი 0 კმ-ით, გამოშვების წელი {y}, განბაჟებული, კერძო გამყიდველისგან (დღგ-ს გარეშე).', // [native]
  'As a dealer would list it: {v}. The listings do not say whether a dealer’s price includes 18% VAT.':
    'დილერის განცხადების ფასი: {v}. განცხადებებში არ წერია, შეიცავს თუ არა დილერის ფასი 18% დღგ-ს.', // [native]
  'myauto.ge asking prices, {a} to {b}: {n} listings.': 'myauto.ge-ის მოთხოვნილი ფასები, {a} - {b}: განცხადებები: {n}.', // [native]
  'What it should cost to win at the US auction - not tested yet, go by the current bid':
    'რა უნდა დაჯდეს აშშ-ის აუქციონზე მოგება - ჯერ არ შემოწმებულა, იხელმძღვანელეთ მიმდინარე შეთავაზებით', // [native]
  'What it should cost to win this car at the US auction, learned from Copart bids read after the sale.':
    'რა უნდა დაჯდეს ამ მანქანის მოგება აშშ-ის აუქციონზე; ნასწავლია Copart-ის შეთავაზებებზე, რომლებიც გაყიდვის შემდეგ წავიკითხეთ.', // [native]
  '≈ {v} - not reliable yet': '≈ {v} - ჯერ არ არის სანდო', // [native]
  'Our test so far used bids read while the sale was running ({n} bids), not final prices. On that test the typical miss was {m}. Go by the current bid.':
    'ჩვენმა ტესტმა აქამდე გამოიყენა მიმდინარე ვაჭრობისას წაკითხული შეთავაზებები (რაოდენობა: {n}) და არა საბოლოო ფასები. ამ ტესტში ტიპური აცდენა იყო {m}. იხელმძღვანელეთ მიმდინარე შეთავაზებით.', // [native]
  'Learned from {n} cars in one sale slot. The last bid seen stands in for the final price.':
    'ნასწავლია ერთ სავაჭრო სლოტში გაყიდულ მანქანებზე (რაოდენობა: {n}). საბოლოო ფასის ნაცვლად ბოლო ნანახი შეთავაზებაა აღებული.', // [native]
  'This car’s auction price is already known: {v}. The auction methods learned from it, so this is not a test of them.':
    'ამ მანქანის აუქციონის ფასი უკვე ცნობილია: {v}. აუქციონის მეთოდებმა მასზე ისწავლეს, ამიტომ ეს მათი ტესტი არ არის.', // [native]
  'A live bid of {v} was seen before the sale; live bids end below the final price.':
    'გაყიდვამდე ნანახი იყო მიმდინარე შეთავაზება: {v}; მიმდინარე შეთავაზებები საბოლოო ფასზე დაბლა მთავრდება.', // [native]
  'A bid of {v} has already been seen on this lot.': 'ამ ლოტზე უკვე ნანახია შეთავაზება: {v}.', // [native]

  // ---- the path chart
  'Resale over the next 6 months': 'გადაყიდვის ფასი მომდევნო 6 თვეში', // [native]
  'Most likely resale from {a} today to {b} in 6 months; when it is expected to sell, {date}, about {v}.':
    'ყველაზე სავარაუდო გადაყიდვის ფასი: დღეს {a}, 6 თვეში {b}; მოსალოდნელი გაყიდვისას ({date}) დაახლოებით {v}.', // [native]
  'Most likely resale from {a} today to {b} in 6 months.':
    'ყველაზე სავარაუდო გადაყიდვის ფასი: დღეს {a}, 6 თვეში {b}.', // [native]
  'sells {date}: {v}': 'იყიდება {date}: {v}', // [native]
  'Date': 'თარიღი', // [native]
  'Most likely': 'ყველაზე სავარაუდო', // [native]

  // ---- the bid settings
  'Profit you want, % of the resale': 'სასურველი მოგება, გადაყიდვის %', // [native]
  'Comes off the resale. The price formula gives no value; 12% is our assumption.':
    'აკლდება გადაყიდვის ფასს. ფასის ფორმულა მნიშვნელობას არ იძლევა; 12% ჩვენი დაშვებაა.', // [native]
  'Repair contingency, $': 'შეკეთების რეზერვი, $', // [native]
  'Held back on top of your repair estimate. $500 is the price formula’s default.':
    'გადადებულია თქვენი შეკეთების შეფასების ზემოთ. $500 ფასის ფორმულის ნაგულისხმევი მნიშვნელობაა.', // [native]
  'Safety cushion, % of the gap to the low end': 'უსაფრთხოების მარაგი, ქვედა ზღვრამდე სხვაობის %', // [native]
  'How much of the gap between the likely resale and its low end to hold back. 100% is the default.':
    'სავარაუდო გადაყიდვის ფასსა და მის ქვედა ზღვარს შორის სხვაობის რა ნაწილი გადაიდოს. ნაგულისხმევია 100%.', // [native]
  'Cost of money, % a year': 'ფულის ღირებულება, % წელიწადში', // [native]
  'Sets the holding cost shown beside the bid. It is not taken off the bid.':
    'განსაზღვრავს შეთავაზებასთან ნაჩვენებ შენახვის ხარჯს. ის შეთავაზებას არ აკლდება.', // [native]
  'Back to the default settings': 'ნაგულისხმევ პარამეტრებზე დაბრუნება', // [native]

  // ---- compare every method (spec 4.9)
  'Which price': 'რომელი ფასი', // [native]
  'Resale': 'გადაყიდვა', // [native]
  'New price': 'ახალი მანქანის ფასი', // [native]
  'Auction': 'აუქციონი', // [native]
  'Resale in Rustavi - {n} methods tested': 'გადაყიდვა რუსთავში - შემოწმებული მეთოდები: {n}', // [native]
  'New price in Georgia - {n} methods tested': 'ახალი მანქანის ფასი საქართველოში - შემოწმებული მეთოდები: {n}', // [native]
  'Auction price - {n} methods tested': 'აუქციონის ფასი - შემოწმებული მეთოდები: {n}', // [native]
  'No auction method has a valid test yet. The order below is the highest-scoring so far - test not valid yet.':
    'აუქციონის არცერთ მეთოდს ჯერ ვალიდური ტესტი არ აქვს. ქვემოთ რიგი არის აქამდე საუკეთესო ქულების მიხედვით - ტესტი ჯერ არ არის ვალიდური.', // [native]
  'Each method’s price is for today; the column “when it sells” is the figure at the expected sale date, which the bid uses.':
    'თითოეული მეთოდის ფასი დღევანდელია; სვეტი „გაყიდვისას“ არის ფასი მოსალოდნელი გაყიდვის თარიღზე, რომელსაც შეთავაზება იყენებს.', // [native]
  'No method could price this car for this target.': 'ამ მიზნისთვის ამ მანქანის შეფასება ვერცერთმა მეთოდმა შეძლო.', // [native]
  'Method': 'მეთოდი',
  'Price': 'ფასი', // [native]
  '8 in 10': '10-დან 8',
  'About 8 in 10': '10-დან 8-ის შესახებ', // [native]
  'When it sells': 'გაყიდვისას', // [native]
  'About typical miss': 'ტიპური აცდენის შესახებ', // [native]
  'Test cases': 'ტესტის შემთხვევები', // [native]
  'About tested on': 'შემოწმების შესახებ', // [native]
  'Against the chosen one': 'არჩეულთან შედარებით', // [native]
  'About could not be told apart': 'განმარტება: ვერ განვასხვავეთ', // [native]
  'Test score only - runs on our training computer, cannot price this car':
    'მხოლოდ ტესტის ქულა - მუშაობს ჩვენს სავარჯიშო კომპიუტერზე, ამ მანქანას ვერ აფასებს', // [native]
  'Needs a myauto.ge listing’s own estimate, which a VIN does not have':
    'სჭირდება myauto.ge-ის განცხადების საკუთარი შეფასება, რომელიც VIN-ს არ აქვს', // [native]
  'Could not price this car': 'ამ მანქანის შეფასება ვერ მოხერხდა', // [native]
  'chosen (highest-scoring so far)': 'არჩეული (აქამდე საუკეთესო ქულით)', // [native]
  'chosen': 'არჩეული', // [native]
  '{d} more error per car; no interval yet': 'ერთ მანქანაზე მეტი შეცდომა: {d}; ინტერვალი ჯერ არ არის', // [native]
  '{d} more error per car: clearly behind': 'ერთ მანქანაზე მეტი შეცდომა: {d}; აშკარად ჩამორჩება', // [native]
  '{d} more error per car: could not be told apart': 'ერთ მანქანაზე მეტი შეცდომა: {d}; ვერ განვასხვავეთ', // [native]

  // ---- tour (tour.ts)
  'The VIN': 'VIN', // [native]
  'Paste the 17-character VIN from the auction listing. We look the car up in our car database.':
    'ჩასვით აუქციონის განცხადებიდან 17-სიმბოლოიანი VIN. მანქანას ჩვენს მანქანების ბაზაში ვეძებთ.', // [native]
  'Repair estimate': 'შეკეთების ხარჯის შეფასება', // [native]
  'We never guess repairs. Type your estimate - the bid comes off it dollar for dollar.':
    'შეკეთების ხარჯს არასდროს ვვარაუდობთ. ჩაწერეთ თქვენი შეფასება - შეთავაზებას ის დოლარი დოლარზე აკლდება.', // [native]
  'The bid': 'შეთავაზება', // [native]
  'The most to bid at the auction and still keep your profit. Tap the number to see how it is built.':
    'მაქსიმუმი, რისი შეთავაზებაც აუქციონზე შეიძლება მოგების შენარჩუნებით. შეეხეთ რიცხვს, რომ ნახოთ, როგორ აიგო.', // [native]
  'How sure we are': 'რამდენად დარწმუნებული ვართ', // [native]
  'Solid, Rough, Guess or Not tested yet. Tap it for the reasons and the rule behind the word.':
    'მყარი, მიახლოებითი, ვარაუდი ან ჯერ არ შემოწმებულა. შეეხეთ, რომ ნახოთ მიზეზები და სიტყვის უკან მდგომი წესი.', // [native]
  'Every number explains itself': 'ყოველი რიცხვი თავად ხსნის თავს', // [native]
  'Tap any row to see where the number comes from, how sure it is and when not to trust it.':
    'შეეხეთ ნებისმიერ სტრიქონს, რომ ნახოთ, საიდან მოდის რიცხვი, რამდენად სანდოა და როდის არ უნდა ვენდოთ.', // [native]

  // ---- missing-value words (Trail / Num `missing`)
  'not known yet': 'ჯერ უცნობია', // [native]
  'not entered - no bid without it': 'არ არის შეყვანილი - მის გარეშე შეთავაზება არ არის', // [native]
  'not entered: this is before repairs': 'არ არის შეყვანილი: ეს შეკეთებამდეა', // [native]
  'no bid until a repair estimate is entered': 'შეკეთების შეფასების შეყვანამდე შეთავაზება არ არის', // [native]
  'no bid': 'შეთავაზება არ არის', // [native]
  'not given - this deal is rough': 'არ ვაჩვენებთ - გარიგება მიახლოებითია', // [native]
  'not given - the auction price is not tested yet': 'არ ვაჩვენებთ - აუქციონის ფასი ჯერ არ შემოწმებულა', // [native]
  'not reliable yet': 'ჯერ არ არის სანდო', // [native]

  // ---- older Price-by-VIN components (features/vinprice), renamed to "price formula" (D3)
  'price formula alone': 'მხოლოდ ფასის ფორმულა', // [native]
  'too few sales of this model for the price formula; this is the regression it falls back to':
    'ამ მოდელის გაყიდვები ფასის ფორმულისთვის ძალიან ცოტაა; ეს არის რეგრესია, რომელსაც ის მიმართავს', // [native]
  'the price formula alone, for comparison': 'მხოლოდ ფასის ფორმულა, შესადარებლად', // [native]

  // ---- fefix1: the car page's way into the chat (/chat/?vin=<VIN>)
  'Ask about this car': 'იკითხეთ ამ მანქანის შესახებ', // [native]
  // ---- fefix1: a failed look-up of a short VIN is a failure, not "not a VIN"
  'the cars we hold with this VIN': 'ამ VIN-ით შენახული მანქანები', // [native]
};

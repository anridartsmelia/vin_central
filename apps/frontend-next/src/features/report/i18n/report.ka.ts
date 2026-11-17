/** Georgian for features/report (merged by src/i18n/index.ts through import.meta.glob). Keys other packages
 *  already define (Year, Make, Model, Resale, Time to sell, VIN, Data snapshot, State, Waiting ...) are not repeated. */
export const KA: Record<string, string> = {
  // menu, page heads
  'Full report': 'სრული ანგარიში',
  'One VIN, everything we know': 'ერთი VIN, ყველაფერი, რაც ვიცით',
  'Tick what you want to know about this car. The report runs on the server, so you can close the page and come back; it is kept for 90 days.':
    'მონიშნეთ, რისი გაგება გსურთ ამ მანქანაზე. ანგარიში სერვერზე მზადდება, ამიტომ შეგიძლიათ გვერდი დახუროთ და მოგვიანებით დაბრუნდეთ; ის 90 დღე ინახება.',
  'My reports': 'ჩემი ანგარიშები',
  'All reports': 'ყველა ანგარიში',
  'Start a new report': 'ახალი ანგარიშის დაწყება',
  'Sample data: this page is showing a built-in example. No server was asked and nothing was spent.':
    'სანიმუშო მონაცემები: გვერდი აჩვენებს ჩაშენებულ მაგალითს. სერვერს არაფერი ეკითხა და თანხა არ დახარჯულა.',

  // form
  'The 17-character VIN, or its first characters to search our cars.': '17-სიმბოლოიანი VIN ან მისი პირველი სიმბოლოები ჩვენს მანქანებში მოსაძებნად.',
  'Without it there is no bid limit: we never guess repairs.': 'მის გარეშე შეთავაზების ზღვარი არ გამოითვლება: შეკეთების ხარჯს არასდროს ვვარაუდობთ.',
  'Enter a VIN of 6 to 17 letters and digits.': 'შეიყვანეთ VIN, 6-დან 17-მდე ასო და ციფრი.',
  'What to include': 'რა შევიდეს ანგარიშში',
  'Facts we have': 'ფაქტები, რაც უკვე გვაქვს',
  'Free. Read from our own database.': 'უფასო. იკითხება ჩვენი მონაცემთა ბაზიდან.',
  'Paid data collection': 'ფასიანი მონაცემების შეგროვება',
  'Ticked means reuse what we already hold. Only "Refresh (paid)" spends money.':
    'მონიშვნა ნიშნავს უკვე არსებული მონაცემების გამოყენებას. თანხას მხოლოდ „განახლება (ფასიანი)“ ხარჯავს.',
  'Price and bid (Oracle)': 'ფასი და შეთავაზება (Oracle)',
  'Free. Our price models for this car.': 'უფასო. ჩვენი ფასების მოდელები ამ მანქანისთვის.',
  'Market (Demand Lab)': 'ბაზარი (Demand Lab)',
  'Free. Where demand for this model and segment is heading.': 'უფასო. საითკენ მიდის მოთხოვნა ამ მოდელსა და სეგმენტზე.',
  'Dealers (IMDb)': 'დილერები (IMDb)',
  'Free. Georgian dealers who buy cars like this one.': 'უფასო. ქართველი დილერები, რომლებიც ასეთ მანქანებს ყიდულობენ.',
  'AI guarantee decision': 'AI საგარანტიო გადაწყვეტილება', // [native] ka-terms-binding 5.3: საგარანტიო გადაწყვეტილება
  'Ticked means reuse a recent decision. Only "Refresh (paid)" asks the AI again.':
    'მონიშვნა ნიშნავს ბოლო გადაწყვეტილების გამოყენებას. AI-ს თავიდან მხოლოდ „განახლება (ფასიანი)“ ეკითხება.',

  // modules
  'Vehicle record and attributes': 'მანქანის ჩანაწერი და მახასიათებლები',
  'Auction history and photos': 'აუქციონების ისტორია და ფოტოები',
  'NHTSA decode': 'NHTSA-ს გაშიფვრა',
  'APIAuctions lookup': 'APIAuctions-ში მოძიება',
  'CarFax report': 'CarFax-ის ანგარიში',
  'AutoHelperBot (office VPN)': 'AutoHelperBot (ოფისის VPN)',
  'Verdict with live-bid rules': 'დასკვნა მიმდინარე შეთავაზების წესებით',
  'Bid limit with repair estimate': 'შეთავაზების ზღვარი შეკეთების ხარჯით',
  'Expected auction price': 'მოსალოდნელი აუქციონის ფასი',
  'Expected profit and chance of profit': 'მოსალოდნელი მოგება და მოგების შანსი',
  'Method comparison': 'მეთოდების შედარება',
  'Where this model and segment is heading': 'საითკენ მიდის ეს მოდელი და სეგმენტი',
  'Demand trend': 'მოთხოვნის ტენდენცია',
  'Signals and emerging trends for its segment': 'სიგნალები და ახალი ტენდენციები მის სეგმენტში',
  'Comparable myauto.ge listings': 'მსგავსი განცხადებები myauto.ge-ზე',
  'Top Georgian dealers likely to buy this car': 'ქართველი დილერები, რომლებიც ამ მანქანას სავარაუდოდ იყიდიან',
  'Matching dealer lots': 'დილერებისთვის შესაფერისი ლოტები',

  // badges, rows
  'Free': 'უფასო',
  'Paid: about {cost} a call': 'ფასიანი: დაახლოებით {cost} ერთ მოთხოვნაზე',
  'about {n} s': 'დაახლოებით {n} წმ',
  'about {n} min': 'დაახლოებით {n} წთ',
  'up to {n} min': '{n} წთ-მდე',
  'Not validated': 'არ არის შემოწმებული',
  'Always included': 'ყოველთვის შედის',
  'Held: {date}': 'გვაქვს: {date}',
  'Nothing held yet': 'ჯერ არაფერი გვაქვს',
  'older than {n} days': '{n} დღეზე ძველი',
  'Refresh (paid)': 'განახლება (ფასიანი)',
  'Will reuse held data': 'გამოიყენებს არსებულ მონაცემებს',
  'Will make a paid call': 'გააკეთებს ფასიან მოთხოვნას',
  'Nothing recent held: will be skipped': 'ახალი მონაცემები არ გვაქვს: გამოტოვდება',
  'Not available here': 'აქ მიუწვდომელია',
  'Needs a higher role': 'საჭიროა უფრო მაღალი როლი',

  // run bar, dialog
  'Paid refresh ticked: about {cost} will be spent.': 'მონიშნულია ფასიანი განახლება: დაიხარჯება დაახლოებით {cost}.',
  'Nothing will be spent: paid sources reuse what we already hold.': 'არაფერი დაიხარჯება: ფასიანი წყაროები უკვე არსებულ მონაცემებს იყენებს.',
  'Remaining this month: {left}.': 'ამ თვეში დარჩენილია: {left}.',
  'The cost estimate did not load; the server still checks the limit before any paid call.':
    'ხარჯის შეფასება ვერ ჩაიტვირთა; სერვერი მაინც ამოწმებს ლიმიტს ყოველი ფასიანი მოთხოვნის წინ.',
  'Starting…': 'იწყება…',
  'Run the report': 'ანგარიშის გაშვება',
  'Spend money on this report?': 'დავხარჯოთ თანხა ამ ანგარიშზე?',
  'This will spend about {cost}.': 'დაიხარჯება დაახლოებით {cost}.',
  'The cost is an estimate; the AI decision is metered after the call. A paid call that has started is not stopped by Cancel.':
    'ხარჯი მიახლოებითია; AI-ის გადაწყვეტილების ფასი მოთხოვნის შემდეგ ითვლება. უკვე დაწყებულ ფასიან მოთხოვნას გაუქმება ვერ შეაჩერებს.',
  'Go back': 'დაბრუნება',
  'Spend and run': 'დახარჯვა და გაშვება',
  'This is not a VIN we can read: use 6 to 17 letters and digits.': 'ეს VIN ვერ წავიკითხეთ: გამოიყენეთ 6-დან 17-მდე ასო და ციფრი.',
  'One of the ticked parts is not known to the server. Reload the page and try again.':
    'მონიშნული ნაწილებიდან ერთი სერვერისთვის უცნობია. განაახლეთ გვერდი და სცადეთ თავიდან.',
  'A paid refresh needs your confirmation. Press Run again and confirm.': 'ფასიან განახლებას თქვენი დადასტურება სჭირდება. კვლავ დააჭირეთ გაშვებას და დაადასტურეთ.',
  'You already have 3 reports being prepared. Wait for one to finish, then run this one.':
    'უკვე მზადდება თქვენი 3 ანგარიში. დაელოდეთ ერთ-ერთის დასრულებას და შემდეგ გაუშვით ეს.',
  'the report': 'ანგარიში',
  'the report list': 'ანგარიშების სია',

  // states, reasons
  'Working': 'მუშავდება',
  'Ready': 'მზადაა',
  'Skipped': 'გამოტოვდა',
  'Did not finish': 'ვერ დასრულდა',
  'In the queue': 'რიგშია',
  'Being prepared': 'მზადდება',
  'Complete': 'დასრულდა',
  'Complete, with gaps': 'დასრულდა, ხარვეზებით',
  'Stopped': 'შეჩერდა',
  'Nothing collected recently. Tick Refresh (paid) to collect it.': 'ბოლო დროს არაფერი შეგროვებულა. შესაგროვებლად მონიშნეთ „განახლება (ფასიანი)“.',
  'We could not identify this car, so this part has nothing to work from.': 'ეს მანქანა ვერ ამოვიცანით, ამიტომ ამ ნაწილს დასაყრდენი არ აქვს.',
  'Stopped before it started.': 'შეჩერდა დაწყებამდე.',
  'The monthly spend limit is reached. No call was made.': 'თვიური ხარჯის ლიმიტი ამოწურულია. მოთხოვნა არ გაკეთებულა.',
  'The source did not answer in time.': 'წყარომ დროულად არ უპასუხა.',
  'The source answered with an error.': 'წყარომ შეცდომით უპასუხა.',
  'The server restarted during the run. Run again to reuse what was collected.':
    'მომზადებისას სერვერი გადაიტვირთა. თავიდან გაუშვით, რომ უკვე შეგროვებული გამოიყენოთ.',
  'Office network only. Not available on this server.': 'მხოლოდ ოფისის ქსელში. ამ სერვერზე მიუწვდომელია.',
  'The AI service is not set up on this server.': 'ამ სერვერზე AI სერვისი არ არის გამართული.',
  'Paid sources and scrapers are switched off on this server.': 'ამ სერვერზე ფასიანი წყაროები და მონაცემების შემგროვებლები გამორთულია.',
  'Enter a repair estimate to get this part.': 'ამ ნაწილისთვის შეიყვანეთ შეკეთების ხარჯის შეფასება.',
  'This source is not set up on this server.': 'ეს წყარო ამ სერვერზე არ არის გამართული.',
  'Your role cannot use this source.': 'თქვენს როლს ამ წყაროს გამოყენება არ შეუძლია.',
  'Needs “{part}”, which did not finish.': 'საჭიროებს ნაწილს „{part}“, რომელიც ვერ დასრულდა.',

  // verdict words
  'Bid, up to the limit': 'შეთავაზება, ზღვრამდე',
  'Bid, above the current bid': 'შეთავაზება, მიმდინარეზე მეტი',
  'Stop: bidding has reached our limit': 'შეჩერდით: შეთავაზებებმა ჩვენს ზღვარს მიაღწია',
  'Walk away: bidding is above our limit': 'უარი თქვით: შეთავაზებები ჩვენს ზღვარზე მაღალია',
  'Do not bid: it cannot make money': 'ნუ გააკეთებთ შეთავაზებას: მოგება შეუძლებელია',
  'Need a repair estimate': 'საჭიროა შეკეთების ხარჯის შეფასება',
  'Cannot value this car': 'ამ მანქანის შეფასება ვერ ხერხდება',
  'Not a vehicle we forecast': 'ასეთ მანქანას არ ვაპროგნოზებთ',
  'Bid': 'შეთავაზება',
  'Do not bid': 'ნუ გააკეთებთ შეთავაზებას',
  'No verdict yet': 'დასკვნა ჯერ არ არის',

  // report view
  'Report not found': 'ანგარიში ვერ მოიძებნა',
  'This report does not exist, has expired (reports are kept 90 days), or belongs to someone else.':
    'ეს ანგარიში არ არსებობს, ვადა გაუვიდა (ანგარიშები 90 დღე ინახება) ან სხვას ეკუთვნის.',
  'Data as of {date}': 'მონაცემები თარიღით: {date}',
  'Created {when}': 'შეიქმნა: {when}',
  'Repair estimate {usd}': 'შეკეთების ხარჯის შეფასება: {usd}',
  'Spent {cost}': 'დაიხარჯა: {cost}',
  'Cancel': 'გაუქმება',
  'Print': 'ამობეჭდვა',
  'Run again (reuse only)': 'თავიდან გაშვება (მხოლოდ არსებული მონაცემებით)',
  'Preparing: {done} of {all} parts ready': 'მზადდება: მზადაა {done} ნაწილი, სულ {all}',
  'Still working. The report keeps running on the server: you can close this page and open it later from My reports.':
    'ჯერ კიდევ მუშავდება. ანგარიში სერვერზე გრძელდება: შეგიძლიათ დახუროთ გვერდი და მოგვიანებით გახსნათ „ჩემი ანგარიშებიდან“.',
  'The last update did not arrive; trying again.': 'ბოლო განახლება ვერ მოვიდა; ვცდით თავიდან.',
  'How the report ran': 'როგორ მომზადდა ანგარიში',
  'reused': 'ხელახლა გამოყენებული',
  'paid {cost}': 'გადახდილი: {cost}',
  '{n} s': '{n} წმ',
  '{m} min {s} s': '{m} წთ {s} წმ',

  // document
  'Numbers come from two data snapshots: the data was refreshed while this report ran.':
    'რიცხვები მონაცემების ორი ასლიდანაა: ანგარიშის მომზადებისას მონაცემები განახლდა.',
  'Vehicle': 'მანქანა',
  'Collected reports': 'შეგროვებული ანგარიშები',
  'Price and bid': 'ფასი და შეთავაზება',
  'Sources and dates': 'წყაროები და თარიღები',
  'VIN {vin} · report {id} · data as of {date} · printed {now}': 'VIN {vin} · ანგარიში {id} · მონაცემები: {date} · დაიბეჭდა: {now}',
  '{part}: nothing to show.': '{part}: საჩვენებელი არაფერია.',
  'This number rests on the auction price model, which has no valid test yet. Use it as a rough guide only.':
    'ეს რიცხვი ეყრდნობა აუქციონის ფასის მოდელს, რომელსაც ჯერ სანდო შემოწმება არ გაუვლია. გამოიყენეთ მხოლოდ მიახლოებით ორიენტირად.',
  'Source: {src}': 'წყარო: {src}',
  'data of {date}': 'მონაცემები: {date}',
  'older data': 'ძველი მონაცემები',
  'reused, nothing spent': 'ხელახლა გამოყენებული, არაფერი დახარჯულა',
  'Trim': 'კომპლექტაცია',
  'Body': 'ძარა',
  'Engine': 'ძრავი',
  'Segment': 'სეგმენტი',
  'Model generation': 'მოდელის თაობა',
  'Lot': 'ლოტი',
  'Result': 'შედეგი',
  'Place': 'ადგილი',
  'No auction lots are recorded for this VIN.': 'ამ VIN-ზე აუქციონის ლოტები ჩაწერილი არ არის.',
  'Photo of the car': 'მანქანის ფოტო',
  'Collected': 'შეგროვდა',
  'Lots found': 'ნაპოვნი ლოტები',
  'Owners': 'მფლობელები',
  'Accidents': 'ავარიები',
  'Title events': 'საკუთრების დოკუმენტის ცვლილებები',
  'Open the CarFax PDF': 'CarFax-ის PDF-ის გახსნა',
  'bid at most {usd}': 'შეთავაზება მაქსიმუმ {usd}',
  'Risks': 'რისკები',
  'Bid seen: {amount} ({source})': 'დაფიქსირებული შეთავაზება: {amount} ({source})',
  'seen {when}': 'დაფიქსირდა: {when}',
  'when it was seen is unknown': 'როდის დაფიქსირდა, უცნობია',
  'used in the verdict': 'გამოყენებულია დასკვნაში',
  'the final price of a past auction': 'დასრულებული აუქციონის საბოლოო ფასი',
  'not used: too old or of unknown age': 'არ გამოიყენება: ძველია ან ასაკი უცნობია',
  'Enter a repair estimate to get a bid limit.': 'შეთავაზების ზღვრისთვის შეიყვანეთ შეკეთების ხარჯის შეფასება.',
  'Before repair': 'შეკეთებამდე',
  'Landed cost': 'ჩამოყვანის ღირებულება',
  'Margin': 'მარჟა',
  'Price-engine formula (reference): {usd}': 'ფასის ფორმულა (შესადარებლად): {usd}',
  'Likely range {low} to {high}': 'სავარაუდო დიაპაზონი: {low} - {high}',
  'when it is expected to sell, {date}': 'მოსალოდნელი გაყიდვისას, {date}',
  'Few new-car prices are known for this model: a rough figure.': 'ამ მოდელზე ახალი მანქანის ცოტა ფასია ცნობილი: მიახლოებითი რიცხვია.',
  'half of such cars sell in {low} to {high} months': 'ასეთი მანქანების ნახევარი იყიდება {low} - {high} თვეში',
  'Expected profit': 'მოსალოდნელი მოგება',
  'Chance of profit': 'მოგების შანსი',
  'Rank': 'ადგილი',
  'Error': 'ცდომილება',
  'no valid test yet': 'სანდო შემოწმება ჯერ არ არის',
  'Steady': 'სტაბილური',
  'for this model generation': 'ამ მოდელის თაობისთვის',
  'for its segment': 'მისი სეგმენტისთვის',
  'next {n} months': 'მომდევნო {n} თვე',
  'Last month': 'ბოლო თვე',
  'Sales that month': 'გაყიდვები იმ თვეში',
  'Change over 3 months': 'ცვლილება 3 თვეში',
  'Demand gauge': 'მოთხოვნის მაჩვენებელი',
  'Supply pressure': 'მიწოდების წნეხი',
  'Market regime': 'ბაზრის რეჟიმი',
  'No emerging trend touches this segment right now.': 'ამჟამად ახალი ტენდენცია ამ სეგმენტს არ ეხება.',
  'Comparable listings': 'მსგავსი განცხადებები',
  'Dealers, median, without 18% VAT': 'დილერები, მედიანა, 18% დღგ-ის გარეშე',
  'Dealers, median as listed': 'დილერები, მედიანა განცხადების ფასით',
  'Private sellers, median': 'კერძო გამყიდველები, მედიანა',
  '{usd} ({n} listings)': '{usd} (განცხადებები: {n})',
  'Dealer prices include 18% VAT and private prices do not, so dealers are compared without VAT.':
    'დილერების ფასებში შედის 18% დღგ, კერძო ფასებში კი არა, ამიტომ დილერებს დღგ-ის გარეშე ვადარებთ.',
  'Dealer #{rank} ({city})': 'დილერი #{rank} ({city})',
  '{d} Georgian dealers bought {n} cars of this model generation in the last year.':
    'ბოლო წელს ამ მოდელის თაობის მანქანები იყიდა ქართველმა დილერებმა: დილერები {d}, მანქანები {n}.',
  'Dealer': 'დილერი',
  'City': 'ქალაქი',
  'Score': 'ქულა',
  'Rating': 'რეიტინგი',
  'Buys, 90 days': 'შესყიდვები, 90 დღე',
  'Buys, 1 year': 'შესყიდვები, 1 წელი',
  'Last buy': 'ბოლო შესყიდვა',
  'No dealer is recommended for this model generation yet.': 'ამ მოდელის თაობისთვის დილერი ჯერ არ არის რეკომენდებული.',
  'Bid at most, before repair': 'შეთავაზება მაქსიმუმ, შეკეთებამდე',
  'No upcoming dealer lot matches this car.': 'მომავალი ლოტებიდან ამ მანქანას არცერთი არ შეესაბამება.',
  '{n} lots from past auctions are hidden.': 'დამალულია დასრულებული აუქციონების ლოტები: {n}.',
  'Guarantee': 'გარანტია',
  'No guarantee': 'გარანტიის გარეშე',
  'Needs a person to review': 'საჭიროებს ადამიანის შემოწმებას',
  'Confidence': 'დარწმუნებულობა',
  'Decided': 'გადაწყდა',
  'Open the full AI assessment': 'AI-ის სრული შეფასების გახსნა',
  'Part': 'ნაწილი',
  'Source': 'წყარო',
  'Data date': 'მონაცემების თარიღი',
  'Reused or paid': 'ხელახლა გამოყენებული თუ გადახდილი',
  'Cost': 'ღირებულება',
  'free': 'უფასო',
  'paid call': 'ფასიანი მოთხოვნა',
  'Created by': 'შემქმნელი',
  'Spent': 'დაიხარჯა',

  // readers of the stored payloads
  'Market value in the US': 'საბაზრო ღირებულება აშშ-ში',
  'All recorded attributes': 'ყველა ჩაწერილი მახასიათებელი',
  'Title or result': 'სტატუსი ან შედეგი',
  'Price or bid': 'ფასი ან შეთავაზება',
  'Photos': 'ფოტოები',
  'Bid recorded': 'ჩაწერილი შეთავაზება',
  'Chance it sells within 3 months': '3 თვეში გაყიდვის შანსი',
  'Median months to sell, this model': 'გაყიდვის მედიანური ვადა თვეებში, ეს მოდელი',
  'Chance it never sells': 'შანსი, რომ არ გაიყიდება',
  'Profit range': 'მოგების დიაპაზონი',
  '{low} to {high}': '{low} - {high}',
  'Expected profit after holding cost': 'მოსალოდნელი მოგება შენახვის ხარჯის შემდეგ',
  'Chance of profit after holding cost': 'მოგების შანსი შენახვის ხარჯის შემდეგ',
  'Typical error': 'ტიპური ცდომილება',
  'Chance that sales rise': 'გაყიდვების ზრდის შანსი',
  'Sales last month': 'გაყიდვები ბოლო თვეში',
  'Expected sales, whole period': 'მოსალოდნელი გაყიდვები, მთელი პერიოდი',
  'Sell-through that month': 'გაყიდვის წილი იმ თვეში',
  'Days to sell, this model': 'გაყიდვის დღეები, ეს მოდელი',
  'Days to sell, whole market': 'გაყიდვის დღეები, მთელი ბაზარი',
  'Dealer purchases, last 6 months': 'დილერების შესყიდვები, ბოლო 6 თვე',
  'Sell-through regime': 'გაყიდვის წილის რეჟიმი',
  'Arrivals regime': 'შემოსვლების რეჟიმი',
  '{tested} models scanned for emerging trends, {flagged} flagged.': 'ახალ ტენდენციებზე შემოწმდა მოდელები: {tested}, მონიშნულია: {flagged}.',
  'flagged': 'მონიშნულია',
  'Events that apply to this car': 'მოვლენები, რომლებიც ამ მანქანას ეხება',
  'All sellers, median, without VAT': 'ყველა გამყიდველი, მედიანა, დღგ-ის გარეშე',
  'The {n} listings': 'განცხადებები ({n})',
  'Seller': 'გამყიდველი',
  'Without VAT': 'დღგ-ის გარეშე',
  'Private': 'კერძო',
  'Model rating': 'მოდელის რეიტინგი',
  'Rank among models': 'ადგილი მოდელებს შორის',
  '{pos} of {of}': '{pos} / {of}',
  'Dealers who bought it, 1 year': 'დილერები, ვინც იყიდა, 1 წელი',
  'Purchases, 1 year': 'შესყიდვები, 1 წელი',
  'Median Georgian sale price': 'მედიანური გაყიდვის ფასი საქართველოში',
  'Days to sell in Georgia': 'გაყიდვის დღეები საქართველოში',
  'Why': 'რატომ',
  'Guarantee, with a doll risk': 'გარანტია, კუკლის რისკით',
  'Data collected after this decision is newer than it.': 'ამ გადაწყვეტილების შემდეგ შეგროვებული მონაცემები უფრო ახალია.',

  // summary
  'Summary': 'შეჯამება',
  'No summary: none of the parts it is made from finished.': 'შეჯამება არ არის: მისი არცერთი შემადგენელი ნაწილი არ დასრულებულა.',
  'Verdict: {verdict}.': 'დასკვნა: {verdict}.',
  'Bid at most {bid} (repair {repair} included).': 'შეთავაზება მაქსიმუმ {bid} (შეკეთება {repair} გათვალისწინებულია).',
  'Bid at most {bid}.': 'შეთავაზება მაქსიმუმ {bid}.',
  'Expected resale {resale} when it sells, in about {months} months.': 'მოსალოდნელი გადაყიდვის ფასი {resale}, გაყიდვა დაახლოებით {months} თვეში.',
  'Expected resale {resale} when it sells.': 'მოსალოდნელი გადაყიდვის ფასი გაყიდვისას: {resale}.',
  'It should sell in about {months} months.': 'სავარაუდოდ გაიყიდება დაახლოებით {months} თვეში.',
  'Most likely buyers:': 'ყველაზე სავარაუდო მყიდველები:',
  'AI guarantee decision: {ai}.': 'AI-ის გადაწყვეტილება გარანტიაზე: {ai}.',
  'Expected profit and auction prices in this report are not validated.': 'ამ ანგარიშში მოსალოდნელი მოგება და აუქციონის ფასები შემოწმებული არ არის.',
  'Expected sale date: {date}': 'მოსალოდნელი გაყიდვის თარიღი: {date}',
  'Verdict': 'დასკვნა',

  // list
  'Filter by VIN': 'ფილტრი VIN-ით',
  'Filter': 'გაფილტვრა',
  'Show everyone’s reports': 'ყველას ანგარიშის ჩვენება',
  'No report for this VIN yet.': 'ამ VIN-ზე ანგარიში ჯერ არ არის.',
  'No reports yet. Start one from a VIN.': 'ანგარიშები ჯერ არ არის. დაიწყეთ VIN-ით.',
  'Created': 'შეიქმნა',
  'Pages': 'გვერდები',
  'Previous': 'წინა',
  'Page {page} of {pages}': 'გვერდი {page} / {pages}',

  // D22: the Car page is the Full VIN report (2026-10-21). Drafts for native review.
  'Facts and history': 'ფაქტები და ისტორია', // [native]
  'Price and methods': 'ფასი და მეთოდები', // [native]
  'Dealers likely to buy it': 'დილერები, რომლებიც სავარაუდოდ იყიდიან', // [native]
  'Ready, with gaps: some parts have nothing to show.': 'მზადაა, ხარვეზებით: ზოგიერთ ნაწილს საჩვენებელი არაფერი აქვს.', // [native]
  'the full report': 'სრული ანგარიში', // [native]
  '{done} of {all} parts ready': 'მზად არის ნაწილები: {done} / {all}', // [native]
  'Parts of this report': 'ანგარიშის ნაწილები', // [native]
  'Nothing collected recently. Tick it under “Add to this report” to collect it (paid).': 'ბოლო დროს არაფერი შეგროვებულა. შესაგროვებლად მონიშნეთ ის ბლოკში „ანგარიშში დამატება“ (ფასიანი).', // [native]
  'Paste a VIN: the answer comes first, and the full report on the car builds itself below it.': 'ჩასვით VIN: ჯერ პასუხი გამოჩნდება, ქვემოთ კი მანქანის სრული ანგარიში თავად მომზადდება.', // [native]
  'Report number': 'ანგარიშის ნომერი', // [native]
  'Link copied': 'ბმული დაკოპირდა', // [native]
  'Copy permanent link': 'მუდმივი ბმულის კოპირება', // [native]
  'Report progress': 'ანგარიშის მომზადების პროგრესი', // [native]
  'This report was made without a repair estimate.': 'ეს ანგარიში შეკეთების შეფასების გარეშე მომზადდა.', // [native]
  'This report was made with a repair estimate of {usd}.': 'ეს ანგარიში მომზადდა შეკეთების შეფასებით {usd}.', // [native]
  'Make it again with the estimate above': 'ხელახლა მომზადება ზემოთ მითითებული შეფასებით', // [native]
  'Add to this report': 'ანგარიშში დამატება', // [native]
  'Paid sources. What we already hold is in the report for free; a tick asks the source again and costs money.':
    'ფასიანი წყაროები. რაც უკვე გვაქვს, ანგარიშში უფასოდ შედის; მონიშვნა წყაროს ხელახლა ეკითხება და თანხა იხარჯება.', // [native]
  'about {cost}': 'დაახლოებით {cost}', // [native]
  'Print / Save as PDF': 'ბეჭდვა / PDF-ად შენახვა', // [native]
  'Reports for this car': 'ამ მანქანის ანგარიშები', // [native]
  'Every Full VIN report is kept for 90 days.': 'ყოველი სრული VIN ანგარიში 90 დღე ინახება.', // [native]
  'Every Full VIN report is kept for 90 days. Admins can show everyone’s.': 'ყოველი სრული VIN ანგარიში 90 დღე ინახება. ადმინისტრატორს შეუძლია ყველასი ნახოს.', // [native]
  // UX car-report pass (2026-10-21): drafts for native review.
  'Bid limit before repairs': 'მაქსიმალური ფასი აუქციონზე, შეკეთებამდე', // [native]
  'Shown as the bid before repairs.': 'ნაჩვენებია შეთავაზება შეკეთებამდე.', // [native]
  'Not configured on this instance.': 'ამ სერვერზე არ არის გამართული.', // [native]
  'Our car database': 'ჩვენი მანქანების ბაზა', // [native]
  'Our auction records and photos': 'ჩვენი აუქციონის ჩანაწერები და ფოტოები', // [native]
  'NHTSA, the US government VIN decoder (free)': 'NHTSA, აშშ-ის სახელმწიფო VIN-გამშიფრავი (უფასო)', // [native]
  'APIAuctions (paid auction data)': 'APIAuctions (ფასიანი აუქციონის მონაცემები)', // [native]
  'CarFax (paid history report)': 'CarFax (ფასიანი ისტორიის ანგარიში)', // [native]
  'AutoHelperBot (office network only)': 'AutoHelperBot (მხოლოდ ოფისის ქსელში)', // [native]
  'Our price models': 'ჩვენი ფასის მოდელები', // [native]
  'Our resale price model': 'ჩვენი გადაყიდვის ფასის მოდელი', // [native]
  'Our new-price records for Georgia': 'ახალი მანქანების ფასები საქართველოში, ჩვენი ჩანაწერები', // [native]
  'Our auction price model': 'ჩვენი აუქციონის ფასის მოდელი', // [native]
  'Our time-to-sell model': 'ჩვენი გაყიდვის ვადის მოდელი', // [native]
  'Our method tests': 'ჩვენი მეთოდების შემოწმება', // [native]
  'Our market forecast': 'ჩვენი ბაზრის პროგნოზი', // [native]
  'Our sales records in Georgia': 'ჩვენი გაყიდვების ჩანაწერები საქართველოში', // [native]
  'Our market signals': 'ჩვენი ბაზრის სიგნალები', // [native]
  'myauto.ge listings (our saved copy)': 'myauto.ge-ს განცხადებები (ჩვენი შენახული ასლი)', // [native]
  'Our dealer purchase records': 'დილერების შესყიდვების ჩვენი ჩანაწერები', // [native]
  'Shown to admins only': 'ჩანს მხოლოდ ადმინისტრატორისთვის', // [native]
  'Bid up to, before repairs: take your repair cost off this figure.': 'შეთავაზება მაქსიმუმ, შეკეთებამდე: ამ თანხას გამოაკელით შეკეთების ხარჯი.', // [native]
  'No bid limit could be worked out for this car.': 'ამ მანქანისთვის მაქსიმალური ფასი აუქციონზე ვერ გამოითვალა.', // [native]
  'Priced. No bid limit could be worked out for this car.': 'ფასი დათვლილია. ამ მანქანისთვის მაქსიმალური ფასი აუქციონზე ვერ გამოითვალა.', // [native]
  'Bid at most {bid} before repairs: take your repair cost off it.': 'შეთავაზება მაქსიმუმ {bid} შეკეთებამდე: გამოაკელით შეკეთების ხარჯი.', // [native]
  'No bid: even before repairs the costs are above the resale.': 'შეთავაზება არ არის: შეკეთებამდეც კი ხარჯები გადაყიდვის ფასს აღემატება.', // [native]
  'This is not a VIN: a VIN never has the letters I, O or Q.': 'ეს არ არის VIN: VIN-ში ასოები I, O და Q არასდროს გვხვდება.', // [native]
  'A VIN has 17 letters and digits; this one has {n}. For an older record, pick the car from the suggestions.': 'VIN 17 ასოსა და ციფრს შეიცავს; ამას აქვს {n}. ძველი ჩანაწერისთვის მანქანა შემოთავაზებული სიიდან აირჩიეთ.', // [native]
  'This is not a VIN we can read: a VIN has 17 letters and digits, without I, O or Q.': 'ამ VIN-ს ვერ ვკითხულობთ: VIN 17 ასოსა და ციფრს შეიცავს, I, O და Q-ს გარეშე.', // [native]
  'This link is to a report that belongs to someone else, or that has expired (reports are kept 90 days). You can run the same report for yourself: the free parts cost nothing.': 'ეს ბმული სხვისი ან ვადაგასული ანგარიშისაა (ანგარიშები 90 დღე ინახება). იგივე ანგარიში შეგიძლიათ საკუთარი თავისთვის მოამზადოთ: უფასო ნაწილები არაფერი ღირს.', // [native]
  'Run it for me': 'ჩემთვის მომზადება', // [native]
  'Make it again before repairs': 'ხელახლა მომზადება შეკეთებამდე', // [native]
  'This is not a VIN we can price': 'ამ VIN-ით ფასს ვერ დავთვლით', // [native]
  'A VIN has 17 letters and digits; this one has {n}. Check it against the auction listing.': 'VIN 17 ასოსა და ციფრს შეიცავს; ამას აქვს {n}. შეადარეთ აუქციონის განცხადებას.', // [native]
  'A VIN never has the letters I, O or Q; this one has {letters}. They are usually 1 and 0.': 'VIN-ში ასოები I, O და Q არასდროს გვხვდება; ამაში არის {letters}. ჩვეულებრივ, ეს 1 და 0-ია.', // [native]
  'Check it against the auction listing.': 'შეადარეთ აუქციონის განცხადებას.', // [native]
  'Back to the VIN form': 'VIN-ის ფორმაზე დაბრუნება', // [native]
  'This report has already finished, so there is nothing to stop.': 'ეს ანგარიში უკვე დასრულდა, შესაჩერებელი აღარაფერია.', // [native]
  // The price engine's verdict reasons and risks, composed from their codes (verdictWords.ts). Drafts for native review.
  'A car like this resells for about {v} in Rustavi, around {date}.': 'ასეთი მანქანის გადაყიდვის ფასი რუსთავში, დაახლოებით {date}: დაახლოებით {v}.', // [native]
  'A car like this resells for about {v} in Rustavi.': 'ასეთი მანქანის გადაყიდვის ფასი რუსთავში: დაახლოებით {v}.', // [native]
  'Expect about {m} months to sell it once it is listed.': 'გაყიდვას, განცხადების გამოქვეყნებიდან, დაახლოებით {m} თვე დასჭირდება.', // [native]
  'Before repairs, the most to pay is {v}; every dollar of repair comes off that.': 'შეკეთებამდე მაქსიმალური შეთავაზება: {v}; შეკეთების ყოველი დოლარი ამას აკლდება.', // [native]
  'Sales of cars of this type ({segment}) are up {pct}% over six months.': 'ამ ძარის ტიპის ({segment}) მანქანების გაყიდვები ექვს თვეში {pct}%-ით გაიზარდა.', // [native]
  'Sales of cars of this type ({segment}) are down {pct}% over six months, so expect a longer wait than the time to sell says.': 'ამ ძარის ტიპის ({segment}) მანქანების გაყიდვები ექვს თვეში {pct}%-ით შემცირდა, ამიტომ გაყიდვას შეიძლება გაყიდვის ვადაზე მეტი დრო დასჭირდეს.', // [native]
  'Damage is recorded as {damage}, which often makes a car not worth repairing for resale.': 'ჩაწერილი დაზიანება: {damage}. ასეთი დაზიანების შემდეგ მანქანის შეკეთება გადასაყიდად ხშირად არ ღირს.', // [native]
  'Damage recorded: {damage}.': 'ჩაწერილი დაზიანება: {damage}.', // [native]
  'The title is “{title}”. A branded title limits how the car can be registered and resold, and the resale price is worked out from ordinary sales.': 'საბუთის ტიპი: „{title}“. ასეთი საბუთი ზღუდავს მანქანის რეგისტრაციას და გადაყიდვას, გადაყიდვის ფასი კი ჩვეულებრივი გაყიდვებით არის გამოთვლილი.', // [native]
  '{km} km is high: well beyond the mileage of most of the sales this price is worked out from.': '{km} კმ მაღალი გარბენია: ბევრად აღემატება იმ გაყიდვების უმეტესობის გარბენს, რომლებითაც ეს ფასი გამოითვალა.', // [native]
  'A rule change is in force for this kind of car. The range is wider; the middle is not moved, because we know the direction but not the size.': 'ამ ტიპის მანქანებზე ახალი წესი მოქმედებს. დიაპაზონი გაფართოებულია; შუა წერტილი არ გადაგვიწევია, რადგან ცვლილების მიმართულება ვიცით, ზომა კი არა.', // [native]
  'Priced on the whole model {unit}, all years together, from only {n} company sales: fewer than the {low} needed to price a model on its own. Treat its prices as rough.': 'ფასი დათვლილია მთელ მოდელზე ({unit}), ყველა წელი ერთად, კომპანიის მხოლოდ {n} გაყიდვით: ეს ნაკლებია, ვიდრე მოდელის ცალკე შესაფასებლად საჭირო მინიმუმი ({low}). ფასები მიახლოებითად მიიღეთ.', // [native]
  'Priced on the whole model {unit}, all years together ({n} company sales), so cars of other generations set this price too.': 'ფასი დათვლილია მთელ მოდელზე ({unit}), ყველა წელი ერთად (კომპანიის {n} გაყიდვა), ამიტომ ამ ფასზე სხვა თაობის მანქანებიც მოქმედებს.', // [native]
  'Only {n} company sales of {unit}, fewer than the {low} needed to price a model on its own. Treat its prices as rough.': '{unit}: კომპანიის მხოლოდ {n} გაყიდვა, ნაკლები, ვიდრე მოდელის ცალკე შესაფასებლად საჭირო მინიმუმი ({low}). ფასები მიახლოებითად მიიღეთ.', // [native]
  'Treat the numbers as rough: {why}.': 'ციფრები მიახლოებითად მიიღეთ: {why}.', // [native]
  'This car is outside what the price engine covers, so the prices come from our backup models.': 'ეს მანქანა ფასების ძრავის დაფარვის მიღმაა, ამიტომ ფასები ჩვენი სარეზერვო მოდელებიდანაა.', // [native]
  'The last bid we saw, {amount}, is too old to use. Check the live bid before you bid.': 'ბოლო ნანახი შეთავაზება ({amount}) ძალიან ძველია და არ გამოიყენება. შეთავაზებამდე შეამოწმეთ მიმდინარე შეთავაზება.', // [native]
  'A bid of {amount} is recorded for this car, but we do not know when it was seen, so it is not used. Check the live bid before you bid.': 'ამ მანქანაზე ჩაწერილია შეთავაზება {amount}, მაგრამ არ ვიცით, როდის იყო ნანახი, ამიტომ არ გამოიყენება. შეთავაზებამდე შეამოწმეთ მიმდინარე შეთავაზება.', // [native]
  'The auction for this lot was on {date} and has ended. Do not plan a bid on this lot.': 'ამ ლოტის აუქციონი {date} იყო და დასრულდა. ამ ლოტზე შეთავაზებას ნუ დაგეგმავთ.', // [native]

  // server values composed on the client (recorded damage/title, sale status, market events, regime, dealer why)
  'As the auction recorded it': 'როგორც აუქციონმა ჩაწერა', // [native]
  'Sold on approval': 'გაიყიდა გამყიდველის თანხმობით', // [native]
  'Sold, no minimum price': 'გაიყიდა, მინიმალური ფასის გარეშე', // [native]
  'Minimum bid set': 'დაწესებულია მინიმალური შეთავაზება', // [native]
  'Not sold': 'არ გაიყიდა', // [native]
  'Upcoming sale': 'მომავალი აუქციონი', // [native]
  'On sale now': 'ახლა იყიდება', // [native]
  'Outside shock': 'გარე შოკი', // [native]
  'Rule change': 'წესის ცვლილება', // [native]
  'Tax or duty change': 'გადასახადის ან ბაჟის ცვლილება', // [native]
  'Exchange rate change': 'გაცვლითი კურსის ცვლილება', // [native]
  'Supply change': 'მიწოდების ცვლილება', // [native]
  'Loan and interest change': 'სესხისა და საპროცენტო განაკვეთის ცვლილება', // [native]
  'Market event': 'ბაზრის მოვლენა', // [native]
  'expected to raise demand': 'სავარაუდოდ ზრდის მოთხოვნას', // [native]
  'expected to lower demand': 'სავარაუდოდ ამცირებს მოთხოვნას', // [native]
  'effect not clear yet': 'გავლენა ჯერ გაურკვეველია', // [native]
  'no effect expected': 'გავლენა მოსალოდნელი არ არის', // [native]
  'in force from {date}': 'ძალაშია, დაწყების თარიღი: {date}', // [native]
  'Calm: nothing unusual': 'მშვიდი: უჩვეულო არაფერია', // [native]
  'Watching: something may be changing': 'დაკვირვება: შესაძლოა რაღაც იცვლება', // [native]
  'Alarm: a lasting change may have started': 'განგაში: შესაძლოა ხანგრძლივი ცვლილება დაიწყო', // [native]
  'A lasting change has started': 'ხანგრძლივი ცვლილება დაიწყო', // [native]
  'bought {n} like it in the last year': 'ბოლო წელს იყიდა {n} მსგავსი', // [native]
  '{n} in the last 90 days': 'ბოლო 90 დღეში {n}', // [native]
  'last bought {date}': 'ბოლო შესყიდვა {date}', // [native]
  // fix-web 2026-10-22: a cancel takes effect between parts (stage probe)
  'Stops after the part being prepared now is finished.': 'ჩერდება, როცა ახლა მომზადებადი ნაწილი დასრულდება.', // [native]
  'Stopping: the part being prepared now finishes first.': 'ჩერდება: ჯერ ახლა მომზადებადი ნაწილი დასრულდება.', // [native]

  // ---- fefix1: the report runner's reason codes that had no words (they were shown raw, e.g. "no_estimate")
  'Our price methods have no figure for this car.': 'ჩვენს ფასის მეთოდებს ამ მანქანისთვის რიცხვი არ აქვთ.', // [native]
  'The price service was not reachable during this run.': 'ამ გაშვების დროს ფასების სერვისი მიუწვდომელი იყო.', // [native]
  'This part has not been worked out for this car yet.': 'ეს ნაწილი ამ მანქანისთვის ჯერ არ გამოთვლილა.', // [native]
  'The source refused our login.': 'წყარომ ჩვენი შესვლა არ მიიღო.', // [native]
  'Too many reports are running at once. Try again in a moment.': 'ერთდროულად ძალიან ბევრი ანგარიში მზადდება. სცადეთ ცოტა ხანში.', // [native]
  'The system was busy. Try again in a moment.': 'სისტემა დატვირთული იყო. სცადეთ ცოტა ხანში.', // [native]
  'This part had already finished.': 'ეს ნაწილი უკვე დასრულებული იყო.', // [native]
  'The car is not ready for the AI decision yet: collect its sources first.': 'მანქანა AI გადაწყვეტილებისთვის ჯერ მზად არ არის: ჯერ მისი წყაროები შეაგროვეთ.', // [native]
  'This part could not be completed.': 'ეს ნაწილი ვერ დასრულდა.', // [native]

  // ---- fefix1: "Copy permanent link" where the browser lets the page copy nothing (plain http)
  'Copy this link': 'დააკოპირეთ ეს ბმული', // [native]
  'This browser does not let the page copy it: select the link and copy it yourself.':
    'ეს ბრაუზერი გვერდს კოპირების უფლებას არ აძლევს: მონიშნეთ ბმული და თავად დააკოპირეთ.', // [native]

  // ---- fefix1: field names of the NHTSA decode and of the recorded attributes (fieldNames.ts), never raw ids
  'Series': 'სერია', // [native]
  'Manufacturer': 'მწარმოებელი', // [native]
  'Vehicle type': 'სატრანსპორტო საშუალების ტიპი', // [native]
  'Doors': 'კარები', // [native]
  'Seats': 'ადგილები', // [native]
  'Rows of seats': 'სავარძლების რიგები', // [native]
  'Gears': 'გადაცემები', // [native]
  'Engine model': 'ძრავის მოდელი', // [native]
  'Engine layout': 'ძრავის განლაგება', // [native]
  'Engine power (hp)': 'ძრავის სიმძლავრე (ცხ. ძ.)', // [native]
  'Engine power (kW)': 'ძრავის სიმძლავრე (კვტ)', // [native]
  'Engine size (litres)': 'ძრავის მოცულობა (ლიტრი)', // [native]
  'Engine size (cc)': 'ძრავის მოცულობა (სმ³)', // [native]
  'Second fuel': 'მეორე საწვავი', // [native]
  'Electrification': 'ელექტრიფიკაცია', // [native]
  'Turbo': 'ტურბო', // [native]
  'Valve train': 'სარქველების მექანიზმი', // [native]
  'Weight class': 'წონის კლასი', // [native]
  'Factory country': 'ქარხნის ქვეყანა', // [native]
  'Factory state': 'ქარხნის შტატი', // [native]
  'Factory city': 'ქარხნის ქალაქი', // [native]
  'Factory company': 'ქარხნის კომპანია', // [native]
  'Steering side': 'საჭის მხარე', // [native]
  'Front airbags': 'წინა უსაფრთხოების ბალიშები', // [native]
  'Side airbags': 'გვერდითი უსაფრთხოების ბალიშები', // [native]
  'Curtain airbags': 'ფარდისებრი უსაფრთხოების ბალიშები', // [native]
  'Knee airbags': 'მუხლის უსაფრთხოების ბალიშები', // [native]
  'Seat belts': 'უსაფრთხოების ღვედები', // [native]
  'Other restraints': 'სხვა დამცავი სისტემები', // [native]
  'Anti-lock brakes': 'მუხრუჭების ანტიბლოკირების სისტემა (ABS)', // [native]
  'Stability control': 'სტაბილურობის კონტროლი', // [native]
  'Tyre pressure monitor': 'საბურავების წნევის კონტროლი', // [native]
  'Front wheel size': 'წინა საბურავის ზომა', // [native]
  'Rear wheel size': 'უკანა საბურავის ზომა', // [native]
  'Battery (kWh)': 'აკუმულატორი (კვტ·სთ)', // [native]
  'Battery type': 'აკუმულატორის ტიპი', // [native]
  'Title (paperwork)': 'საბუთი (ტიტული)', // [native]
  'Location': 'ადგილმდებარეობა', // [native]
  'Sale date': 'აუქციონის თარიღი', // [native]
  'Sale result': 'აუქციონის შედეგი', // [native]
  'Current bid': 'მიმდინარე შეთავაზება აუქციონზე', // [native]
  'Market value (auction estimate)': 'საბაზრო ღირებულება (აუქციონის შეფასება)', // [native]
  'Main damage': 'ძირითადი დაზიანება', // [native]
  'Other damage': 'სხვა დაზიანება', // [native]
  'Repair cost (auction estimate)': 'შეკეთების ღირებულება (აუქციონის შეფასება)', // [native]
  'Engine (litres)': 'ძრავი (ლიტრი)', // [native]
  'Colour': 'ფერი', // [native]
  'Keys': 'გასაღებები', // [native]
  'Factory': 'ქარხანა', // [native]
  'Lot number': 'ლოტის ნომერი', // [native]
  'Highlights': 'მთავარი შენიშვნები', // [native]
  'Runs and drives': 'იქოქება და მოძრაობს', // [native]
};

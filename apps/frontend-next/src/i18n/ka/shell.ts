/**
 * Georgian for the shell: header, navigation, settings, routes.
 * Owner: WP2 (stage B). Created empty by WP1 so the merge in ../index.ts compiles from day one.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Mark every draft a native speaker must confirm with a trailing  // [native]  comment.
 *
 * Reused from other dictionaries (so not repeated here): 'Show me around', 'Try again',
 * 'For technical readers', 'Back', 'Next', 'Done', 'Skip tour' (ka/shared.ts);
 * 'Did the AI win?', 'today' (lib/ka.ts).
 * Terminology (spec 8.3, decision D3): an auction bid is შეთავაზება, never ფსონი.
 */
export const SHELL: Record<string, string> = {
  // ---- the four destinations (spec 3.1, 8.3)
  'Car': 'მანქანა', // [native]
  'Market': 'ბაზარი', // [native]
  'Signals': 'სიგნალები', // [native]
  'Learn': 'ახსნა', // [native]
  'Main': 'მთავარი მენიუ', // [native]
  'Skip to the answer': 'პირდაპირ პასუხზე გადასვლა', // [native]

  // ---- header
  'Data to {date}, {age}': 'ბოლო მონაცემები: {date}, {age}', // [native]
  'Checking how fresh the data is': 'ვამოწმებთ, რამდენად ახალია მონაცემები', // [native]
  'Data date not known: the server did not answer': 'მონაცემების თარიღი უცნობია: სერვერმა არ უპასუხა', // [native]
  'About the data date': 'მონაცემების თარიღის შესახებ', // [native]
  'Explain this screen': 'ამ ეკრანის ახსნა', // [native]

  // ---- settings
  'Settings': 'პარამეტრები', // [native]
  'Theme': 'თემა', // [native]
  'Auto': 'ავტომატური', // [native]
  'Light': 'ღია', // [native]
  'Dark': 'მუქი', // [native]
  'Auto follows your device.': '„ავტომატური“ მიჰყვება თქვენი მოწყობილობის პარამეტრს.', // [native]
  'Explain mode': 'ახსნის რეჟიმი', // [native]
  'For presenting to a room: larger text, thicker underlines under the words you can tap, and an explanation on every card.':
    'პრეზენტაციისთვის: უფრო დიდი ტექსტი, უფრო სქელი ხაზი იმ სიტყვების ქვეშ, რომლებზეც შეგიძლიათ დააჭიროთ, და ახსნა ყველა ბარათზე.', // [native]
  'A short guided walk through this screen.': 'ამ ეკრანის მოკლე, ნაბიჯ-ნაბიჯ გაცნობა.', // [native]

  // ---- a route this copy of the data cannot answer, a missing page, a crashed page
  'Price a car by model': 'მანქანის ფასი მოდელით', // [native]
  'This copy of the market data has no sale prices, so a car cannot be priced by model here. This is missing, not zero.':
    'ბაზრის მონაცემების ამ ასლში გაყიდვის ფასები არ არის, ამიტომ აქ მანქანის ფასს მოდელით ვერ შევაფასებთ. ეს მონაცემი აკლია და არა ნულია.', // [native]
  'Pricing by VIN still works: it uses its own data.':
    'VIN-ით შეფასება მაინც მუშაობს: ის საკუთარ მონაცემებს იყენებს.', // [native]
  'Price a car by VIN': 'მანქანის შეფასება VIN-ით', // [native]
  'This copy of the market data has no test of the AI methods against the simpler ones, so there is no result to show here.':
    'ბაზრის მონაცემების ამ ასლში არ არის ტესტი, რომელიც AI მეთოდებს უფრო მარტივ მეთოდებს ადარებს, ამიტომ აქ საჩვენებელი შედეგი არ გვაქვს.', // [native]
  'Every method, the AI ones included, is still explained in the methods library.':
    'ყველა მეთოდი, მათ შორის AI მეთოდებიც, ახსნილია მეთოდების ბიბლიოთეკაში.', // [native]
  'Open the methods library': 'მეთოდების ბიბლიოთეკის გახსნა', // [native]
  'There is no page at this address': 'ამ მისამართზე გვერდი არ არის', // [native]
  'The link may be from an older version of the app. Every screen is still reachable from the menu.':
    'ბმული შესაძლოა აპლიკაციის ძველი ვერსიიდან იყოს. ყველა ეკრანი კვლავ ხელმისაწვდომია მენიუდან.', // [native]
  'Go to Car': 'მანქანის გვერდზე გადასვლა', // [native]
  'This screen could not be drawn': 'ამ ეკრანის ჩვენება ვერ მოხერხდა', // [native]
  'Something in this screen failed. The other screens still work: pick one from the menu.':
    'ამ ეკრანზე რაღაც შეფერხდა. დანარჩენი ეკრანები მუშაობს: აირჩიეთ რომელიმე მენიუდან.', // [native]

  // ---- the shell tour (shell/tour.tsx), used on a page that has no tour of its own
  'Four places': 'ოთხი განყოფილება', // [native]
  'Car answers what to bid on one car. Market says where sales are heading. Signals lists models that may be starting to move. Learn explains every method and word.':
    '„მანქანა“ გეტყვით, რა შეთავაზება გააკეთოთ აუქციონზე ერთ მანქანაზე. „ბაზარი“ აჩვენებს, საით მიდის გაყიდვები. „სიგნალები“ ჩამოთვლის მოდელებს, რომლებიც შესაძლოა მოძრაობას იწყებენ. „ახსნა“ განმარტავს ყველა მეთოდსა და სიტყვას.', // [native]
  'How fresh the data is': 'რამდენად ახალია მონაცემები', // [native]
  'Every number on every screen comes from market data up to this date. The older it is, the more the market may have moved since.':
    'ყველა ეკრანზე ყველა ციფრი ამ თარიღამდე არსებულ ბაზრის მონაცემებს ეყრდნობა. რაც უფრო ძველია თარიღი, მით მეტად შეიძლება ბაზარი მას შემდეგ შეცვლილიყო.', // [native]
  'English or Georgian': 'ინგლისური თუ ქართული', // [native]
  'Switch the language at any time. Your choice is remembered on this device.':
    'ენა ნებისმიერ დროს შეგიძლიათ შეცვალოთ. თქვენი არჩევანი ამ მოწყობილობაზე დაიმახსოვრება.', // [native]
  'Tap ? on any screen for what it answers and how to read it. Any number with a dotted underline opens its own explanation too.':
    'ნებისმიერ ეკრანზე დააჭირეთ ნიშანს „?“, რომ ნახოთ, რას პასუხობს ეკრანი და როგორ წაიკითხოთ. წერტილოვანი ხაზით გახაზული ყოველი ციფრიც საკუთარ ახსნას ხსნის.', // [native]
  'Light or dark, and Explain mode for presenting: larger text and an explanation on every card.':
    'ღია ან მუქი თემა და ახსნის რეჟიმი პრეზენტაციისთვის: უფრო დიდი ტექსტი და ახსნა ყველა ბარათზე.', // [native]
};

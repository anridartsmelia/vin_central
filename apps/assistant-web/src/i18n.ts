/**
 * The chat app's words. Every English key has a Georgian one (tests/chat.test.tsx checks it).
 * Written for a car buyer, not an engineer: no route names, no codes, no costs of the assistant itself (admins see those under
 * Details). The Georgian is a careful draft that still wants a native reader: // [native]
 */
export type Lang = 'en' | 'ka';

const EN = {
  appName: 'Assistant',
  backToApp: 'Back to VIN Central',
  loading: 'Loading…',

  // ---- history
  newChat: 'New chat',
  search: 'Search chats',
  today: 'Today',
  earlier: 'Earlier',
  noChats: 'No chats yet. Your questions are kept here.',
  noMatches: 'No chat matches “{q}”.',
  listFailed: 'Your chats could not be loaded.',
  reload: 'Load again',
  chatActions: 'More for “{title}”',
  rename: 'Rename',
  renameLabel: 'Chat name',
  save: 'Save',
  cancelEdit: 'Cancel',
  renameFailed: 'The name was not saved. Try again.',
  delete: 'Delete',
  deleteConfirm: 'Delete “{title}”? This cannot be undone.',
  deleteFailed: 'The chat was not deleted. Try again.',
  chatNotFound: 'That chat could not be opened. It may have been deleted, or it belongs to another account.',
  menu: 'Chats',
  close: 'Close',

  // ---- start screen
  emptyTitle: 'What do you want to know about a car?',
  emptyScope: 'The assistant looks things up in VIN Central for you: prices in Georgia, how long a car takes to sell, the market and dealers. It cannot buy or change anything, and it always asks before anything that costs money.',
  vinLabel: 'VIN',
  vinHint: '17 characters, on the windscreen or the car’s papers',
  vinCount: '{n} of 17',
  vinBadChars: 'A VIN never has the letters I, O or Q.',
  vinTooLong: 'A VIN has exactly 17 characters.',
  vinOk: 'Looks like a VIN',
  vinAsk: 'Ask about this car',
  vinAskMsg: 'What car is {vin}, and what would it sell for in Georgia?',
  vinClear: 'Clear the VIN',
  carTitle: 'About this car',
  openCar: 'Open the car page',
  marketTitle: 'Or ask about the market',
  adminTitle: 'For administrators',

  // ---- suggestions (label shown, message sent)
  'car.price': 'Price in Georgia',
  'car.price.q': 'What would {vin} sell for in Georgia?',
  'car.time': 'Time to sell',
  'car.time.q': 'How long would {vin} take to sell in Georgia?',
  'car.math': 'How the price is worked out',
  'car.math.q': 'Show the statistical price for {vin} and how it was worked out.',
  'car.facts': 'What car is it?',
  'car.facts.q': 'What do you know about {vin}?',
  'q.rising': 'Which models are rising in demand right now?',
  'q.formula': 'How is the price in Georgia worked out?',
  'q.describe': 'What does a 2018 Toyota Camry sell for in Georgia?',
  'q.dealers': 'Which dealers buy cars like a 2016 Toyota Prius?',
  'q.users': 'How many people use VIN Central, by role?',
  'q.jobs': 'What is waiting in the job queue?',
  'q.spend': 'How much have paid lookups cost this month?',
  'q.health': 'Is everything in VIN Central running?',
  followTitle: 'Ask next',

  // ---- composer
  placeholder: 'Ask about a car, a price or the market…',
  placeholderCar: 'Ask anything about this car…',
  composerLabel: 'Your question',
  carChip: 'Car {vin}',
  carChipRemove: 'Stop asking about {vin}',
  send: 'Send',
  stop: 'Stop',
  disclaimer: 'Answers come from VIN Central’s data. Nothing that costs money runs without your OK.',
  notConfigured: 'The assistant is not set up on this server yet. Everything else in VIN Central works as usual.',
  lowBudget: 'You have used most of today’s questions. They start again at midnight, Georgian time.',

  // ---- messages
  you: 'You',
  working: 'Looking it up…',
  checking: 'Checking {what}…',
  checked1: 'Checked 1 source',
  checkedN: 'Checked {n} sources',
  stepDone: 'done',
  stepRunning: 'checking',
  stepError: 'did not answer',
  stepRefused: 'not available for your role',
  details: 'Details',
  hideDetails: 'Hide details',
  sourcesTitle: 'Sources checked',
  noSources: 'No VIN Central lookup was needed.',
  untracedTitle: 'Figures to double-check',
  untracedBody: 'These figures did not come straight from a VIN Central lookup: {list}.',
  costLine: 'Cost of this answer: {usd}',
  copy: 'Copy',
  copied: 'Copied',
  edit: 'Edit',
  editHint: 'Put this question back in the box to change it',
  retry: 'Try again',
  askAgain: 'Ask again',
  jumpLatest: 'Jump to the latest',
  answerReady: 'The assistant answered:',

  // ---- notes the platform writes (by code), and errors
  'note.daily_cap_user': 'You have reached today’s limit for questions. It starts again at midnight, Georgian time. Everything else in VIN Central works as usual.',
  'note.daily_cap_global': 'The assistant has reached today’s limit for everyone. It starts again at midnight, Georgian time. Everything else in VIN Central works as usual.',
  'note.question_cap': 'This question needs more work than one question may use. Ask something narrower, for example about one car.',
  'note.model_refusal': 'The assistant cannot help with that. It answers questions about cars, prices, the market and dealers.',
  'note.not_found': 'This chat no longer exists. Start a new one.',
  'note.max_steps': 'The assistant stopped after reading as much as one question may. Ask a narrower question for the rest.',
  'note.max_tokens': 'The answer reached its length limit and was cut here.',
  'note.engine_failed': 'The answer was interrupted.',
  'note.internal_error': 'Something went wrong on our side.',
  'note.not_configured': 'The assistant is not set up on this server yet.',
  'note.empty': 'The assistant could not put an answer together. Try asking in other words.',
  'note.stopped': 'You stopped this answer.',
  'note.network': 'VIN Central could not be reached. Check your connection, then try again.',
  'note.busy': 'The assistant is busy right now. Try again in a moment.',
  'note.concurrency_limited': 'Your previous question is still being answered. Wait for it, then try again.',
  'note.rate_limited': 'Too many requests at once. Wait a moment, then try again.',
  'note.csrf_required': 'The page needs a reload. Reload it, then try again.',
  'note.validation_failed': 'This question could not be sent. Keep it under 4,000 characters.',
  'note.forbidden_role': 'Your account cannot use the assistant.',
  'note.error': 'Something went wrong. Try again.',

  // ---- the paid-lookup card
  payTitle: 'Needs your OK before anything is paid',
  payFor: 'For the car {vin}',
  'pay.carfax': 'CarFax vehicle history',
  'pay.apiauctions': 'Auction records (APIAuctions)',
  'pay.ai_guarantee': 'AI condition check from the photos',
  'pay.not_configured': 'not available here · not charged',
  'pay.needs_role': 'not allowed for your role · not charged',
  'pay.reuse': 'already held · free',
  'pay.included': 'included in the total',
  payTotal: 'Total',
  payNoPrice: 'The price could not be worked out, so this cannot be confirmed. Ask again.',
  payNothingYet: 'Nothing is charged until you press Confirm. This offer is open for another {time}.',
  payNothingToPay: 'None of these can run here, so there is nothing to confirm.',
  payConfirm: 'Confirm and pay {usd}',
  payNo: 'No, thanks',
  payWorking: 'Starting the report…',
  payStarted: 'The report has started. It takes a few minutes.',
  payCancelled: 'Cancelled. Nothing was charged.',
  payExpired: 'This offer has ended. Ask again if you still want it.',
  payUsed: 'This offer was already confirmed or cancelled.',
  payGone: 'This offer is no longer available. Ask again.',
  payNotStarted: 'The report did not start. Try again later.',
  payFailed: 'Your OK did not go through. Try again.',
  openReport: 'Open the report',
  summarize: 'Summarize it here',
  summarizeMsg: 'Summarize the new report for {vin}.',
  minSec: '{m} min {s} s',
  sec: '{s} s',

  // ---- the side panel
  openInApp: 'Open in VIN Central',
  panelTitle: 'VIN Central page',

  // ---- sign in
  signInTitle: 'Sign in to use the assistant',
  signInSub: 'Use your VIN Central email and password.',
  expiredTitle: 'Your session has ended',
  expiredSub: 'Sign in again to carry on. Your chat and anything you typed stay here.',
  disabledTitle: 'This account is no longer active',
  disabledSub: 'Ask your administrator to turn it back on.',
  offlineTitle: 'VIN Central could not be reached',
  offlineSub: 'Check your connection, then try again.',
  email: 'Email',
  password: 'Password',
  signInBtn: 'Sign in',
  signingIn: 'Signing in…',
  wrongLogin: 'Wrong email or password.',
  fillLogin: 'Enter your email and your password.',
  throttled: 'Too many attempts. Try again in {n} s.',
  cookieNotKept: 'Your browser did not keep the sign-in. Allow cookies for this site, then try again.',
  loginUnreachable: 'Cannot sign in right now: VIN Central is not reachable. Try again in a moment.',
  tryAgain: 'Try again',

  // ---- settings and who
  leftToday: '{x} left today',
  theme: 'Theme',
  themeAuto: 'Auto',
  themeLight: 'Light',
  themeDark: 'Dark',
  language: 'Language',
  'role.expert': 'Expert',
  'role.admin': 'Administrator',
  'role.superadmin': 'Superadmin',
} as const;

export type Key = keyof typeof EN;

const KA: Record<Key, string> = {
  appName: 'ასისტენტი', // [native]
  backToApp: 'VIN Central-ში დაბრუნება', // [native]
  loading: 'იტვირთება…', // [native]

  newChat: 'ახალი ჩატი', // [native]
  search: 'ჩატებში ძებნა', // [native]
  today: 'დღეს', // [native]
  earlier: 'ადრე', // [native]
  noChats: 'ჩატები ჯერ არ გაქვთ. თქვენი კითხვები აქ შეინახება.', // [native]
  noMatches: '„{q}“ არცერთ ჩატში არ მოიძებნა.', // [native]
  listFailed: 'ჩატები ვერ ჩაიტვირთა.', // [native]
  reload: 'ხელახლა ჩატვირთვა', // [native]
  chatActions: '„{title}“ — სხვა მოქმედებები', // [native]
  rename: 'სახელის შეცვლა', // [native]
  renameLabel: 'ჩატის სახელი', // [native]
  save: 'შენახვა', // [native]
  cancelEdit: 'გაუქმება', // [native]
  renameFailed: 'სახელი ვერ შეინახა. სცადეთ თავიდან.', // [native]
  delete: 'წაშლა', // [native]
  deleteConfirm: 'წავშალოთ „{title}“? ამის დაბრუნება შეუძლებელია.', // [native]
  deleteFailed: 'ჩატი ვერ წაიშალა. სცადეთ თავიდან.', // [native]
  chatNotFound: 'ეს ჩატი ვერ გაიხსნა. შესაძლოა წაშლილია ან სხვა ანგარიშს ეკუთვნის.', // [native]
  menu: 'ჩატები', // [native]
  close: 'დახურვა', // [native]

  emptyTitle: 'რისი გაგება გსურთ მანქანის შესახებ?', // [native]
  emptyScope: 'ასისტენტი VIN Central-ში თქვენ მაგივრად ეძებს: ფასებს საქართველოში, რამდენ ხანში იყიდება მანქანა, ბაზარს და დილერებს. ის ვერაფერს იყიდის და ვერაფერს შეცვლის, ხოლო ფასიან მოქმედებამდე ყოველთვის გკითხავთ.', // [native]
  vinLabel: 'VIN კოდი', // [native]
  vinHint: '17 სიმბოლო — საქარე მინაზე ან მანქანის დოკუმენტებში', // [native]
  vinCount: '{n} / 17', // [native]
  vinBadChars: 'VIN კოდში ასოები I, O და Q არასდროს გვხვდება.', // [native]
  vinTooLong: 'VIN კოდი ზუსტად 17 სიმბოლოსგან შედგება.', // [native]
  vinOk: 'VIN კოდს ჰგავს', // [native]
  vinAsk: 'ამ მანქანაზე კითხვა', // [native]
  vinAskMsg: 'რა მანქანაა {vin} და რა ფასად გაიყიდება საქართველოში?', // [native]
  vinClear: 'VIN კოდის წაშლა', // [native]
  carTitle: 'ამ მანქანაზე', // [native]
  openCar: 'მანქანის გვერდის გახსნა', // [native]
  marketTitle: 'ან იკითხეთ ბაზრის შესახებ', // [native]
  adminTitle: 'ადმინისტრატორებისთვის', // [native]

  'car.price': 'ფასი საქართველოში', // [native]
  'car.price.q': 'რა ფასად გაიყიდება {vin} საქართველოში?', // [native]
  'car.time': 'გაყიდვის ვადა', // [native]
  'car.time.q': 'რამდენ ხანში გაიყიდება {vin} საქართველოში?', // [native]
  'car.math': 'როგორ ითვლება ფასი', // [native]
  'car.math.q': 'მაჩვენეთ {vin}-ის სტატისტიკური ფასი და როგორ დაითვალა.', // [native]
  'car.facts': 'რა მანქანაა?', // [native]
  'car.facts.q': 'რა იცით {vin}-ის შესახებ?', // [native]
  'q.rising': 'რომელ მოდელებზე იზრდება მოთხოვნა ახლა?', // [native]
  'q.formula': 'როგორ ითვლება ფასი საქართველოში?', // [native]
  'q.describe': 'რა ფასად იყიდება 2018 წლის Toyota Camry საქართველოში?', // [native]
  'q.dealers': 'რომელი დილერები ყიდულობენ 2016 წლის Toyota Prius-ის მსგავს მანქანებს?', // [native]
  'q.users': 'რამდენი ადამიანი იყენებს VIN Central-ს, როლების მიხედვით?', // [native]
  'q.jobs': 'რა ელოდება სამუშაოების რიგში?', // [native]
  'q.spend': 'რა დაჯდა ფასიანი მოძიებები ამ თვეში?', // [native]
  'q.health': 'ყველაფერი გამართულად მუშაობს VIN Central-ში?', // [native]
  followTitle: 'შემდეგი კითხვა', // [native]

  placeholder: 'იკითხეთ მანქანის, ფასის ან ბაზრის შესახებ…', // [native]
  placeholderCar: 'იკითხეთ ნებისმიერი რამ ამ მანქანაზე…', // [native]
  composerLabel: 'თქვენი კითხვა', // [native]
  carChip: 'მანქანა {vin}', // [native]
  carChipRemove: '{vin}-ზე კითხვის შეწყვეტა', // [native]
  send: 'გაგზავნა', // [native]
  stop: 'შეჩერება', // [native]
  disclaimer: 'პასუხები VIN Central-ის მონაცემებს ეყრდნობა. ფასიანი არაფერი გაეშვება თქვენი თანხმობის გარეშე.', // [native]
  notConfigured: 'ასისტენტი ამ სერვერზე ჯერ არ არის გამართული. VIN Central-ის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  lowBudget: 'დღევანდელი კითხვების უმეტესობა უკვე გამოიყენეთ. ისინი შუაღამისას, საქართველოს დროით, განახლდება.', // [native]

  you: 'თქვენ', // [native]
  working: 'ვეძებ…', // [native]
  checking: 'ვამოწმებ: {what}…', // [native]
  checked1: 'შემოწმდა 1 წყარო', // [native]
  checkedN: 'შემოწმდა {n} წყარო', // [native]
  stepDone: 'მზადაა', // [native]
  stepRunning: 'მოწმდება', // [native]
  stepError: 'არ უპასუხა', // [native]
  stepRefused: 'თქვენი როლისთვის მიუწვდომელია', // [native]
  details: 'დეტალები', // [native]
  hideDetails: 'დეტალების დამალვა', // [native]
  sourcesTitle: 'შემოწმებული წყაროები', // [native]
  noSources: 'VIN Central-ში მოძიება საჭირო არ გახდა.', // [native]
  untracedTitle: 'გადასამოწმებელი რიცხვები', // [native]
  untracedBody: 'ეს რიცხვები პირდაპირ VIN Central-ის მოძიებიდან არ მოდის: {list}.', // [native]
  costLine: 'ამ პასუხის ღირებულება: {usd}', // [native]
  copy: 'კოპირება', // [native]
  copied: 'დაკოპირდა', // [native]
  edit: 'შესწორება', // [native]
  editHint: 'კითხვა ისევ ველში ჩაიწერება, რომ შეცვალოთ', // [native]
  retry: 'თავიდან ცდა', // [native]
  askAgain: 'ხელახლა კითხვა', // [native]
  jumpLatest: 'ბოლო პასუხზე გადასვლა', // [native]
  answerReady: 'ასისტენტის პასუხი:', // [native]

  'note.daily_cap_user': 'დღევანდელი კითხვების ლიმიტი ამოიწურა. ის შუაღამისას, საქართველოს დროით, განახლდება. VIN Central-ის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'note.daily_cap_global': 'ასისტენტმა დღევანდელი საერთო ლიმიტი ამოწურა. ის შუაღამისას, საქართველოს დროით, განახლდება. VIN Central-ის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'note.question_cap': 'ეს კითხვა ერთი კითხვისთვის დაშვებულზე მეტ სამუშაოს მოითხოვს. იკითხეთ უფრო კონკრეტულად, მაგალითად, ერთ მანქანაზე.', // [native]
  'note.model_refusal': 'ასისტენტი ამაში ვერ დაგეხმარებათ. ის პასუხობს კითხვებს მანქანების, ფასების, ბაზრისა და დილერების შესახებ.', // [native]
  'note.not_found': 'ეს ჩატი აღარ არსებობს. დაიწყეთ ახალი.', // [native]
  'note.max_steps': 'ასისტენტი შეჩერდა, რადგან ერთი კითხვისთვის დაშვებული მოცულობა ამოიწურა. დანარჩენისთვის დასვით უფრო ვიწრო კითხვა.', // [native]
  'note.max_tokens': 'პასუხმა სიგრძის ლიმიტს მიაღწია და აქ შეწყდა.', // [native]
  'note.engine_failed': 'პასუხი შეწყდა.', // [native]
  'note.internal_error': 'ჩვენს მხარეს რაღაც შეცდომა მოხდა.', // [native]
  'note.not_configured': 'ასისტენტი ამ სერვერზე ჯერ არ არის გამართული.', // [native]
  'note.empty': 'ასისტენტმა პასუხი ვერ შეადგინა. სცადეთ სხვა სიტყვებით.', // [native]
  'note.stopped': 'თქვენ ეს პასუხი შეაჩერეთ.', // [native]
  'note.network': 'VIN Central-თან დაკავშირება ვერ მოხერხდა. შეამოწმეთ ინტერნეტი და სცადეთ თავიდან.', // [native]
  'note.busy': 'ასისტენტი ახლა დაკავებულია. სცადეთ ცოტა ხანში.', // [native]
  'note.concurrency_limited': 'თქვენს წინა კითხვაზე პასუხი ჯერ კიდევ მზადდება. დაელოდეთ და სცადეთ თავიდან.', // [native]
  'note.rate_limited': 'ერთდროულად ძალიან ბევრი მოთხოვნაა. ცოტა დაელოდეთ და სცადეთ თავიდან.', // [native]
  'note.csrf_required': 'გვერდი უნდა განახლდეს. განაახლეთ და სცადეთ თავიდან.', // [native]
  'note.validation_failed': 'კითხვა ვერ გაიგზავნა. ის 4 000 სიმბოლოზე მოკლე უნდა იყოს.', // [native]
  'note.forbidden_role': 'თქვენს ანგარიშს ასისტენტის გამოყენება არ შეუძლია.', // [native]
  'note.error': 'რაღაც შეცდომა მოხდა. სცადეთ თავიდან.', // [native]

  payTitle: 'გადახდამდე საჭიროა თქვენი თანხმობა', // [native]
  payFor: 'მანქანისთვის {vin}', // [native]
  'pay.carfax': 'CarFax-ის ისტორია', // [native]
  'pay.apiauctions': 'აუქციონის ჩანაწერები (APIAuctions)', // [native]
  'pay.ai_guarantee': 'მდგომარეობის AI შეფასება ფოტოებით', // [native]
  'pay.not_configured': 'აქ მიუწვდომელია · არ გადაიხდება', // [native]
  'pay.needs_role': 'თქვენი როლისთვის დაუშვებელია · არ გადაიხდება', // [native]
  'pay.reuse': 'უკვე გვაქვს · უფასოა', // [native]
  'pay.included': 'შედის ჯამში', // [native]
  payTotal: 'სულ', // [native]
  payNoPrice: 'ფასი ვერ დაითვალა, ამიტომ დადასტურება შეუძლებელია. იკითხეთ თავიდან.', // [native]
  payNothingYet: 'სანამ „დადასტურებას“ არ დააჭერთ, არაფერი გადაიხდება. შეთავაზება მოქმედებს კიდევ {time}.', // [native]
  payNothingToPay: 'აქედან ვერცერთი ვერ გაეშვება, ამიტომ დასადასტურებელი არაფერია.', // [native]
  payConfirm: 'დადასტურება და გადახდა: {usd}', // [native]
  payNo: 'არა, გმადლობთ', // [native]
  payWorking: 'ანგარიში იწყება…', // [native]
  payStarted: 'ანგარიში დაიწყო. ამას რამდენიმე წუთი სჭირდება.', // [native]
  payCancelled: 'გაუქმდა. არაფერი გადახდილა.', // [native]
  payExpired: 'შეთავაზების ვადა ამოიწურა. თუ ისევ გჭირდებათ, იკითხეთ თავიდან.', // [native]
  payUsed: 'ეს შეთავაზება უკვე დადასტურებული ან გაუქმებულია.', // [native]
  payGone: 'ეს შეთავაზება აღარ არის ხელმისაწვდომი. იკითხეთ თავიდან.', // [native]
  payNotStarted: 'ანგარიში ვერ დაიწყო. სცადეთ მოგვიანებით.', // [native]
  payFailed: 'თანხმობა ვერ გაიგზავნა. სცადეთ თავიდან.', // [native]
  openReport: 'ანგარიშის გახსნა', // [native]
  summarize: 'აქვე შეჯამება', // [native]
  summarizeMsg: 'შეაჯამეთ {vin}-ის ახალი ანგარიში.', // [native]
  minSec: '{m} წთ {s} წმ', // [native]
  sec: '{s} წმ', // [native]

  openInApp: 'VIN Central-ში გახსნა', // [native]
  panelTitle: 'VIN Central-ის გვერდი', // [native]

  signInTitle: 'ასისტენტის გამოსაყენებლად შედით სისტემაში', // [native]
  signInSub: 'გამოიყენეთ VIN Central-ის ელფოსტა და პაროლი.', // [native]
  expiredTitle: 'თქვენი სესია დასრულდა', // [native]
  expiredSub: 'გასაგრძელებლად ხელახლა შედით. თქვენი ჩატი და აკრეფილი ტექსტი აქვე დარჩება.', // [native]
  disabledTitle: 'ეს ანგარიში აღარ არის აქტიური', // [native]
  disabledSub: 'სთხოვეთ ადმინისტრატორს, ხელახლა ჩართოს.', // [native]
  offlineTitle: 'VIN Central-თან დაკავშირება ვერ მოხერხდა', // [native]
  offlineSub: 'შეამოწმეთ ინტერნეტი და სცადეთ თავიდან.', // [native]
  email: 'ელფოსტა', // [native]
  password: 'პაროლი', // [native]
  signInBtn: 'შესვლა', // [native]
  signingIn: 'შესვლა…', // [native]
  wrongLogin: 'ელფოსტა ან პაროლი არასწორია.', // [native]
  fillLogin: 'შეიყვანეთ ელფოსტა და პაროლი.', // [native]
  throttled: 'ძალიან ბევრი მცდელობა. სცადეთ {n} წამში.', // [native]
  cookieNotKept: 'ბრაუზერმა შესვლა არ შეინახა. ამ საიტისთვის დაუშვით cookie-ები და სცადეთ თავიდან.', // [native]
  loginUnreachable: 'ახლა შესვლა ვერ ხერხდება: VIN Central მიუწვდომელია. სცადეთ ცოტა ხანში.', // [native]
  tryAgain: 'თავიდან ცდა', // [native]

  leftToday: 'დღეს დარჩა {x}', // [native]
  theme: 'თემა', // [native]
  themeAuto: 'ავტო', // [native]
  themeLight: 'ღია', // [native]
  themeDark: 'მუქი', // [native]
  language: 'ენა', // [native]
  'role.expert': 'ექსპერტი', // [native]
  'role.admin': 'ადმინისტრატორი', // [native]
  'role.superadmin': 'სუპერადმინი', // [native]
};

export const DICT: Record<Lang, Record<Key, string>> = { en: { ...EN }, ka: KA };

export function t(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  const s = DICT[lang][key] ?? DICT.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? `{${k}}` : String(vars[k])));
}

/** A key built at run time (a code from the server), or null when this app has no words for it. */
export function keyOf(k: string): Key | null {
  return Object.prototype.hasOwnProperty.call(DICT.en, k) ? (k as Key) : null;
}

/** The server sends each lookup's English label; Georgian by tool name. */
const TOOL_KA: Record<string, string> = {
  find_cars: 'მანქანების ძიება', // [native]
  car_facts: 'მანქანის მონაცემები', // [native]
  vin_report: 'VIN ანგარიში', // [native]
  resale_price: 'გადაყიდვის ფასი', // [native]
  price_by_description: 'ფასი აღწერით', // [native]
  time_to_sell: 'გაყიდვის ვადა', // [native]
  market_outlook: 'ბაზრის პროგნოზი', // [native]
  market_signals: 'ბაზრის სიგნალები', // [native]
  market_catalog: 'ბაზრის კატალოგი', // [native]
  listings: 'განცხადებები (myauto.ge)', // [native]
  dealer_matches: 'შესაფერისი დილერები', // [native]
  explain_term: 'ლექსიკონი', // [native]
  start_report: 'VIN ანგარიშის დაწყება', // [native]
  report_result: 'VIN ანგარიშის წაკითხვა', // [native]
  statistical_price: 'სტატისტიკური ფასი და გამოთვლა', // [native]
  calculations_guide: 'როგორ ითვლება რიცხვები', // [native]
  users_overview: 'მომხმარებლების მიმოხილვა', // [native]
  jobs_overview: 'სამუშაოების მიმოხილვა', // [native]
  spend_overview: 'ხარჯების მიმოხილვა', // [native]
  service_health: 'სერვისის მდგომარეობა', // [native]
};

export function toolLabel(lang: Lang, name: string, english: string): string {
  return lang === 'ka' ? TOOL_KA[name] ?? english : english;
}

export function roleLabel(lang: Lang, role: string): string {
  const k = keyOf(`role.${role}`);
  return k ? t(lang, k) : role;
}

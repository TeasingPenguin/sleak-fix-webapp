import { CATEGORY_IDS, CONTACT_METHOD_IDS, CUSTOMER_TYPE_IDS, PROPERTY_TYPE_IDS, TIMEFRAME_IDS } from "./categories";
import { LIMITS } from "./schemas";
import { SCOPE_MAX } from "./scope";

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
const oneOf = (ids: readonly string[]) => ids.map((id) => `\`${id}\``).join(", ");

/** The developer guide. The allowed values and limits come from the code that checks them, so it can't fall behind. It holds no key. */
export function apiGuide(origin: string): string {
  return `# Sleak Fix API

Add jobs, with photos and videos, to Sleak Fix.

- Address: \`${origin}/api/v1\`
- Send your key with every request: \`Authorization: Bearer sfk_...\`
- Send a \`User-Agent\` header that names your tool, like \`sleakfix-my-tool/1.0\`. Cloudflare blocks some default ones, including Python's \`urllib\`.
- Call it from a server or a script, never from a web page. Keep the key out of code and Git, and don't share it.
- A key can add jobs and check the ones it added. It can't change or delete anything, or see other jobs.

## Reading GoHighLevel messages

Read the customer's whole conversation, whatever the channel: SMS, WhatsApp, Facebook, Instagram or email. Don't filter by message type, and fetch every page.

## 1. Upload photos and videos (optional)

With no files, skip to step 2. The admin can add them later in Sleak Fix, but the API can't.

Make up a new \`draft\` for each job (8 to 64 letters, numbers, dashes or underscores). Send each file as the raw request body, not as a form:

\`\`\`bash
curl -X POST "${origin}/api/v1/media?draft=my-draft-0001" \\
  -H "Authorization: Bearer $SLEAKFIX_API_KEY" \\
  -H "Content-Type: application/octet-stream" --data-binary @photo.jpg

curl -X POST "${origin}/api/v1/media?draft=my-draft-0001&kind=video" \\
  -H "Authorization: Bearer $SLEAKFIX_API_KEY" \\
  -H "Content-Type: application/octet-stream" --data-binary @video.mp4
\`\`\`

Answer: \`{"media":{"id":"...","kind":"image"}}\`. Keep each id.

- Photos: JPG, PNG or WebP, ${mb(LIMITS.imageBytes)} each, up to ${LIMITS.maxImages} a job. HEIC isn't supported, so convert it to JPG first.
- Videos: MP4, MOV or WebM, ${mb(LIMITS.videoBytes)} each, up to ${LIMITS.maxVideos} a job.
- Anything over ${mb(LIMITS.wholeBytes)} has to be sent in parts, and any video can be. Send the parts in order, each up to ${mb(LIMITS.partMaxBytes)}, to the same address with \`kind=video\` and three more values: \`upload\` (made up by you, 16 to 64 letters, numbers, dashes or underscores, and the same for every part), \`offset\` (the byte this part starts at) and \`total\` (the whole file's size in bytes). Each part gets \`202\` with \`{"received":BYTES}\`, which is the next \`offset\`. The last gets \`201\` with the file's id. If a part fails, send it again. \`409 part_offset\` gives the \`offset\` to carry on from as \`at\`. For \`409 part_busy\` or \`409 uploads_full\`, wait a moment and try again. \`post-job.mjs\` does all this for you.
- \`507 no_space\` means the server is short of space. Tell the admin.
- Location data is removed. Look at every file before you upload it: tradesmen will see it, so leave out anything showing faces, names, numbers, addresses or documents.
- Files that aren't added to a job are cleared out after about a week.

## 2. Add the job

\`\`\`bash
curl -X POST "${origin}/api/v1/jobs" \\
  -H "Authorization: Bearer $SLEAKFIX_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "externalId": "ghl:MESSAGE_ID",
    "title": "Leak under the kitchen sink",
    "description": "Water drips from the waste pipe whenever the tap runs.",
    "category": "plumbing",
    "timeframe": "week",
    "postcode": "M21 9FU",
    "customerName": "Sam Example",
    "customerPhone": "07700 900123",
    "preferredContact": "whatsapp",
    "draft": "my-draft-0001",
    "mediaIds": ["ID_FROM_STEP_1"]
  }'
\`\`\`

Answer: \`201\` with \`{"job":{"id","ref","externalId","title","status","photos","videos","createdAt"},"created":true}\`. Times are in milliseconds since 1970.

### Required

| Field | What it is |
|---|---|
| \`externalId\` | Where the job came from: 4 to 120 letters, numbers and \`: . _ -\`. For a GoHighLevel message use \`ghl:\` and the id of the first message about that job. Everyone using the same rule is what stops duplicates. |
| \`title\` | 3 to ${LIMITS.title} characters. |
| \`description\` | 10 to ${LIMITS.description} characters. |
| \`category\` | ${oneOf(CATEGORY_IDS)} |
| \`postcode\` | The full UK postcode where the work is. It sets the pin on the map. Tradesmen only see the rough area until the job is theirs. Never guess it: ask the customer. |

### Optional

| Field | What it is |
|---|---|
| \`status\` | \`paused\` (the default) hides the job from tradesmen until the admin checks it and puts it live. \`open\` shows it to them straight away, so only use it when the admin has asked for that. |
| \`timeframe\` | ${oneOf(TIMEFRAME_IDS)}. The default is \`flexible\`. |
| \`customerName\`, \`customerPhone\`, \`customerEmail\`, \`addressLine\` | The customer's details. Tradesmen can't see these while the job is being priced. Whoever wins it gets the first name and address. |
| \`preferredContact\` | ${oneOf(CONTACT_METHOD_IDS)} |
| \`propertyType\` | ${oneOf(PROPERTY_TYPE_IDS)} |
| \`customerType\` | ${oneOf(CUSTOMER_TYPE_IDS)} |
| \`budgetMin\`, \`budgetMax\` | Whole pounds. |
| \`scopeIn\`, \`scopeOut\` | What the customer wants included and left out, up to ${SCOPE_MAX} characters each. Only what they actually said. |
| \`accessNotes\` | Up to 600 characters. Only shown to the tradesman who wins the job. |
| \`adminNotes\` | Up to 2000 characters. Only the admin sees this. |
| \`draft\`, \`mediaIds\` | The draft and ids from step 1. The first one is the cover. |

**Keep customer details in their own fields.** Every tradesman can read \`title\`, \`description\`, \`scopeIn\` and \`scopeOut\`. Phone numbers, emails, web addresses, and the customer's full name, address or postcode are refused there, but the check can't catch everything. Read the words yourself before sending, and don't paste a whole conversation in. \`accessNotes\` can't hold phone numbers, emails or web addresses either.

## Trying again

It's safe to send the same job again. If that \`externalId\` has already made a job with your key, you get that job back with \`200\` and \`"created":false\`. Nothing on it is changed and no files are added.

## Check your jobs

\`\`\`bash
curl "${origin}/api/v1/jobs" -H "Authorization: Bearer $SLEAKFIX_API_KEY"
curl "${origin}/api/v1/jobs?externalId=ghl:MESSAGE_ID" -H "Authorization: Bearer $SLEAKFIX_API_KEY"
\`\`\`

This gives your last 50 jobs, newest first. Deleted jobs aren't included.

## Errors

Errors look like \`{"error":"code","message":"What went wrong","fields":{"postcode":"..."}}\`. \`fields\` is only there when it's about particular fields.

| Status | What it means |
|---|---|
| \`400\` | Something sent is wrong. Unknown field names are refused too. |
| \`401\` | The key is wrong or has been turned off. |
| \`403\` | With \`error code: 1010\`, Cloudflare blocked it before it reached the API. Send your own \`User-Agent\`. |
| \`409\` | \`already_posted\`: another key has used this \`externalId\`. \`job_deleted\`: its job was deleted. \`media_limit\`: too many files. Don't get round the first two with a new \`externalId\`: ask the admin. |
| \`413\`, \`415\` | The file is too big, or isn't a supported type. |
| \`429\` | Too many requests. Wait for the number of seconds in \`Retry-After\`. Each key can add 50 jobs and upload 300 files a day, and make 120 requests a minute. |
| \`503\` | The postcode lookup is down. Try again shortly. |

This guide is also at \`GET ${origin}/api/v1/guide\`, using your key.
`;
}

# Flow: "Split gift line items into separate orders"

Gift Studio (`/pages/gifting`) puts one cart line per recipient, with the recipient's
address in hidden line item properties (`_gift_name`, `_gift_address1`, `_gift_address2`,
`_gift_city`, `_gift_province`, `_gift_zip`, `_gift_country`, `_gift_batch_id`) plus
visible `Ship To`, `Card Note` and `From`.

The Shopify Flow workflow (built in admin, not deployable from this repo):

1. Trigger: Order created
2. Condition: any line item custom attribute key equals `_gift_batch_id`
3. For each `order.lineItems`, if it has `_gift_batch_id`:
   Send Admin API request `orderCreate` with `flow-split-gift-orders-child-order.liquid`
   ($0 paid order to the recipient, tagged `gift-split-child`, inventory BYPASS, no emails)
4. After the loop: add tag `gift-split` to the paid order, then
   Send Admin API request `fulfillmentCreate` with
   `flow-split-gift-orders-parent-fulfillment.liquid` (marks the gift lines on the paid
   order fulfilled without notifying, so they are not shipped to the buyer)

If a child `orderCreate` fails (bad address), the run shows as failed in Flow > Recent
runs; create that recipient's order by hand from the paid order's `Ship To` property.

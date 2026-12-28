# Publisher

The publisher sends approved, due posts when a channel adapter has credentials. Without a credentials file or `POSTING_ZUGANG_JSON`, nothing is sent.

Channel keys use `brand|platform|handle`, matching `publisher/kanaele.json`. Replace the example inventory with your own accounts.

Setup:

1. Run `supabase/schema.sql`.
2. Add channels, or run `supabase/seed.example.sql` and edit the handles.
3. Keep credentials outside the repository.
4. Set `POSTING_URL`, `POSTING_ANON_KEY`, `POSTING_EMAIL`, and `POSTING_PASSWORT`.

Nothing is published until a founder sets `freigabe = freigegeben`.

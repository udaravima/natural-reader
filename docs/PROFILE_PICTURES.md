# Pictures from the sign-in account

When someone signs in, the app can show the picture of the account they signed
in with. It arrives in the `picture` claim of the ID token. The app has no
setting for it: **Keycloak has to pass the picture on, and by default it doesn't.**

This page is for the person who runs the server. What people see is in the
[user guide](USER_GUIDE.md#profile-your-picture-password-and-signed-in-browsers).

## Turn it on in Keycloak

You need this once for every outside provider people sign in with, such as Google.

1. In the admin console, choose the app's realm, then **Identity providers** and the provider.
2. Open **Mappers** and press **Add mapper**.
3. Fill it in:

   | Field | For Google | For an OpenID Connect provider |
   |---|---|---|
   | **Name** | `picture` | `picture` |
   | **Sync mode override** | **Force** | **Force** |
   | **Mapper type** | **Attribute Importer** | **Attribute Importer** |
   | Where it comes from | **Social Profile JSON Field Path**: `picture` | **Claim**: `picture` |
   | **User Attribute Name** | `picture` | `picture` |

4. Save. Log out of the app and sign in again: the picture appears about a second later.

**Don't leave the sync mode on Inherit.** If the provider's own sync mode is
**Import**, Keycloak then copies the picture only at a person's very first
sign-in, and everyone who already has an account gets none.

Nothing else is needed: Keycloak's `profile` scope already puts the `picture`
attribute into the ID token. People who sign in with a password kept in Keycloak
have no picture there. They can add one in the app.

## What the app does with it

- **It keeps a copy.** After the sign-in the server fetches the picture and stores it in the database. The browser never loads it from the provider.
- **It never holds up a sign-in.** If the picture is slow, missing or refused, the person sees what they had before.
- **It follows the provider.** At every sign-in the server fetches the picture again, so a new one replaces the old.
- **The person's own choice wins.** After someone uploads a picture or removes it, no sign-in changes that. **Use my sign-in picture** under **Settings → Profile** goes back.
- **Anyone signed in can fetch a picture** if they know the person's user id, as with an uploaded one. The app itself shows people only their own.

## What is refused

| The picture | Why |
|---|---|
| not at an `https` address | it could be swapped on the way |
| on a private or local address | otherwise a picture address could make the server call machines on your network |
| over 256 KB | it is shown at 72 pixels |
| not a PNG, JPEG or WebP | the same rule as for an upload |
| only there with a password or token | the server asks for it as a stranger would |

## If no picture appears

1. **Look under Settings → Profile.** If **Use my sign-in picture** shows there, Keycloak passes the picture on. Press it. If the picture can't be fetched, a message says so.
2. **Read the server's log.** It names the reason and at most the picture's host, never the whole address:

   | Line | Meaning |
   |---|---|
   | `Ignored the sign-in account's picture: …` | what Keycloak passed on isn't an `https` address, or is longer than 2,048 characters |
   | `Blocked non-public URL: …` | the address is private, or its name can't be looked up |
   | `Refused a file that isn't over https, from …` | the address, or one it redirects to, is plain `http` |
   | `Refused a file over 262144 bytes from …` | too big, or a web page instead of a picture |
   | `Refused a compressed file from …` | the picture's server compresses it although the app asks for the plain file |
   | `Non-2xx for …: 403` | the provider doesn't give it to strangers |

3. **If there is no button and no such line,** no picture reached the app. Check the mapper, above all **Force**, then log out and sign in again.

## A long picture address

Google's addresses have about 100 characters. Some services use signed ones of
several hundred. The address travels inside the ID token, and the app normally
keeps that token in a cookie, so it can log people out of Keycloak without a
question. A token over 2,400 characters doesn't fit. The sign-in and the
picture still work, but Keycloak asks "Do you want to log out?" when that person
logs out.

Tested with Keycloak 26.8, the realm file this project ships, nginx in front
and a second realm as the outside provider. Not tested with a real Google or
Microsoft account.

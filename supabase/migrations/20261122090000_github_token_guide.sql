-- GitHub's own "Developer settings" page leads as easily to "Create GitHub App" as to a token.
-- The token field now links to GitHub's fine-grained token form, pre-filled (name, Contents: read),
-- and walks through the two choices GitHub cannot pre-fill: the owner and the repositories.
update public.services
   set manifest = jsonb_set(
         manifest,
         '{authMethods}',
         (
           select jsonb_agg(
                    case
                      when method->>'id' = 'api-key' then jsonb_set(
                        method,
                        '{inputs}',
                        (
                          select jsonb_agg(
                                   case
                                     when input->>'key' = 'GITHUB_PAT' then input || jsonb_build_object(
                                       'help', 'A fine-grained token. [Create one on GitHub, pre-filled](https://github.com/settings/personal-access-tokens/new?name=Rerun&description=Rerun+workspace&contents=read)',
                                       'guide', E'1. Open [GitHub''s token form, pre-filled](https://github.com/settings/personal-access-tokens/new?name=Rerun&description=Rerun+workspace&contents=read). If you land on **Create GitHub App**, you are on the wrong page: use this link.\n2. **Resource owner**: the organization that owns the repositories, not your own account, when they belong to one.\n3. **Repository access**: **Only select repositories**, then pick them. For a skill library, the library repository alone is enough.\n4. **Permissions** come pre-filled with **Contents: Read-only**, all a skill library needs. For coworkers that open issues or pull requests, also set **Issues** and **Pull requests** to **Read and write**.\n5. **Generate token**, copy the value starting with `github_pat_` and paste it here.\n6. If the organization approves tokens, it works once an owner has approved it.'
                                     )
                                     else input
                                   end
                                   order by ordinality
                                 )
                            from jsonb_array_elements(method->'inputs') with ordinality as inputs(input, ordinality)
                        )
                      )
                      else method
                    end
                    order by ordinality
                  )
             from jsonb_array_elements(manifest->'authMethods') with ordinality as methods(method, ordinality)
         )
       ),
       updated_at = now()
 where slug = 'github';

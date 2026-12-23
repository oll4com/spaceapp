-- Plan clipboard:eGnPLOrIPPAU Φ3 (40): how a decision closed unanswered is typed in `closed_as`, so the scorecard and the daily REVIEW never read the words of `answer`.
-- Older rows: only the decisions below, by id, as they were counted on 22/12.
ALTER TABLE nous_decisions ADD COLUMN IF NOT EXISTS closed_as text CHECK (closed_as IN ('WITHDRAWN', 'REPLACED', 'BY_SPACE'));
UPDATE nous_decisions SET closed_as = 'BY_SPACE' WHERE status = 'CANCELLED' AND closed_as IS NULL AND id IN (
    'nous_decision:1297dbc1756b4091bae23ecb', 'nous_decision:96e0a0eca644416996ac0895', 'nous_decision:a1d7db64c8144b668925096e', 'nous_decision:18067f5ebc7c4261980ae7fd', 'nous_decision:d001233509f542638bbe6f29',
    'nous_decision:9ed5f4690894403d900c3c7f', 'nous_decision:df0f910fa9da474da905e158', 'nous_decision:5dd4c7af573c495ca2365168', 'nous_decision:b6f0a8e9b14745ef8463a8e1', 'nous_decision:b5b9d273f3ca487b8cd41b6f',
    'nous_decision:09fa78976f8441a78b2f52be', 'nous_decision:eea7408a78d941229aa034e9', 'nous_decision:8662d3a83b504faca216ea8e', 'nous_decision:1f45718829814cd89360fd54', 'nous_decision:4fd3e7d2296846e0948b4988',
    'nous_decision:7157c563eab542e1a33bc74a', 'nous_decision:9cf01d0697c64dd3beaeb44f', 'nous_decision:27f5d65c3d294176ba3f7734', 'nous_decision:afbda42b78c84c53a5b33db5', 'nous_decision:411a21cae0e64a0baba58108',
    'nous_decision:afa17cb882964a0bbc34c261', 'nous_decision:5d1e67ed35614dde9d0b8345', 'nous_decision:5dfa0d7823fd4db988279f9d', 'nous_decision:692e1c8aedba45b98d77361d', 'nous_decision:57182bce7afc44aba3316018',
    'nous_decision:c4c738af4684434f85f062fb', 'nous_decision:f56bd96d3223455f9a1663d7', 'nous_decision:a07aed06d2264bc7b3f621e5', 'nous_decision:b1c84969295f4cd39a40fced', 'nous_decision:faf595d1d7f14a8aa07e5738',
    'nous_decision:42ea041123d442f39fac9cbb', 'nous_decision:6f1894cba9f04e01b043365a', 'nous_decision:95e0c71d332848bfa4c900bc', 'nous_decision:cf61dc11a4b84d11b223db7a', 'nous_decision:9232924d87f24634a782dc74',
    'nous_decision:52ce15dbaf7b468a9147d4ab');
UPDATE nous_decisions SET closed_as = 'REPLACED' WHERE status = 'CANCELLED' AND closed_as IS NULL AND id IN (
    'nous_decision:8a084871d59946c1bd561426', 'nous_decision:0ef228f88bf94509a71828bd', 'nous_decision:9410b51b4c784e0b9c9326a5', 'nous_decision:07a7607e7f7c4317a3096b5c', 'nous_decision:632af541a6de4ef3a4c8194d',
    'nous_decision:86cb5b1b8e3f486ba7532d97', 'nous_decision:41f8b87f2db146f8b801eb80', 'nous_decision:bd3d90dae5c947689ae011b4', 'nous_decision:1352b1d515a0463f81fb7663', 'nous_decision:3dbcce5abe1142cfb0cce7bf',
    'nous_decision:9206b44ef08f4b0cbbe586fa', 'nous_decision:097317cd7eed4e9e9df1ed51', 'nous_decision:7dedd6636c604fd8a56180b6', 'nous_decision:45471585d33d4f9b9ef14058', 'nous_decision:c238947e4ba1453cb8390d26',
    'nous_decision:b69759ec76a0408393303bef', 'nous_decision:e608671d825c41dd838939e8', 'nous_decision:1c5a6ac83a8141b1bc96286b', 'nous_decision:e4b15ff6cae44ef384ef6059', 'nous_decision:dc6bc6c70e544e959e32c6c5',
    'nous_decision:7af3b5a837704675915e2a21', 'nous_decision:5285e10d471d4f5e8b1c41ed', 'nous_decision:53e4f1d8fb264b5f8b239b04', 'nous_decision:5ef36243c8bd4c8b850850c1', 'nous_decision:4a2a39be7cfe488c8187e8c6',
    'nous_decision:9de41bec7f4546a591c28c7d', 'nous_decision:3c61b431c4ce4099b3103646', 'nous_decision:c683a6c3a6554132a9ca7263', 'nous_decision:c407a637e20c427e90e8f83b', 'nous_decision:fa27924fefbd48ef8d79e5f3',
    'nous_decision:eef183f257e04a01b816260d', 'nous_decision:c0e555ba3219427ead40efb6', 'nous_decision:1c30f4c10de349c49cddb8ad', 'nous_decision:e01e7fe2a66f472f9f4916b9', 'nous_decision:861533f9d28140fdb6a35043',
    'nous_decision:fcb82732c58e491c992d6417', 'nous_decision:b36d7965ff0d42b4a23e9202');
UPDATE nous_decisions SET closed_as = 'WITHDRAWN' WHERE status = 'CANCELLED' AND closed_as IS NULL AND id IN (
    'nous_decision:4f79e9a6969940de9006e7fa', 'nous_decision:9b8b2c997f0f40f5b8d73c7b', 'nous_decision:98d552e32a0c4599a68aef91', 'nous_decision:0ad55bd0eb77405fa9450c45', 'nous_decision:809986d3fdba4f4e94a9d924',
    'nous_decision:8d9aebab7d584ca6afee24e8', 'nous_decision:5164f6639db84187bd7362e7', 'nous_decision:b8a381ce093d46348f2a27ad', 'nous_decision:fba76363e6d44229bcb62e90', 'nous_decision:aa8a4d90f9884de983164687',
    'nous_decision:cc8ebc0974a242ee88514aec', 'nous_decision:05fb07b89aa347a7a9c69fc3', 'nous_decision:cf442e3d0a364c80bdafae11', 'nous_decision:b344df317c78417fa6ff3d9f', 'nous_decision:bcb6793577d64a5ab41fdf60',
    'nous_decision:316afaba65f347d1b346cd3b', 'nous_decision:c279b936e40c4727b9c922e3', 'nous_decision:843c13efdd03477badb8537d', 'nous_decision:840899c3c3b44242a3054551', 'nous_decision:5930da5a73a446589aba0364',
    'nous_decision:342f8ccc3a9e4b51be8ec400', 'nous_decision:6b797e177c9142bbbd809b9d', 'nous_decision:7d2dc0ff635346808c2c6bfb', 'nous_decision:9579aceb47fc4a4f97d815f4', 'nous_decision:6046feb55cc947b4ab345049',
    'nous_decision:550fc26bb97144bcb1ddbc15', 'nous_decision:1117e53d1027410e97f8b1a8', 'nous_decision:d13fd7f9df1345c5a29e1d3a', 'nous_decision:a26c6b349cfb46ed8a0c2ec6', 'nous_decision:6afc757853b6408082b01bf5',
    'nous_decision:238f841517cb49edb8445bf9', 'nous_decision:d306c4b68fce4e989b76d2f3', 'nous_decision:10d5453a0c0d4031a2fe031a', 'nous_decision:8207b69dd5bc47fdbacdf293', 'nous_decision:3fcf8b25285d4597b93f57dd',
    'nous_decision:42033805687c4f0d81d281be', 'nous_decision:95b52e426a294429b1dadc08', 'nous_decision:25c0b87efd39458383a08a23', 'nous_decision:dff7073b386f4261a23c2199', 'nous_decision:3ea4168ae2174a89b7dde4cc',
    'nous_decision:8281c26b9184412a91e56d00', 'nous_decision:6d678f0001ba4d12a48bb6ea', 'nous_decision:37a91ce5b5004a1bb3fa82b5', 'nous_decision:7cb11d549ce74618aa3d034d', 'nous_decision:2627467c96a442619a5a28fb',
    'nous_decision:977561bea75a4f9daee4c69a', 'nous_decision:ba6330b35c51489ab07b4f01', 'nous_decision:cea49955e3a24916ab648c8d', 'nous_decision:526dbc3f788c467497a8090b', 'nous_decision:d2f8281350a245f38daa8817',
    'nous_decision:58520ea89f49490bb3473cfe', 'nous_decision:726ab07bc90747a68b026f50', 'nous_decision:37073b9f4c5a427cb2aa40a4', 'nous_decision:d943e19e565d42a399f4c431', 'nous_decision:b8586f414dc74b29bf7561b0',
    'nous_decision:e087097e2be94742b0a24434', 'nous_decision:ad9805b9428141e2afdbf876', 'nous_decision:9640d6ea5bb94a5799a08d84', 'nous_decision:ed5b8f5953e4473595e7317e', 'nous_decision:f308fe724b85497c8f0d05dd',
    'nous_decision:1ba96becb80a4e1aaf35858e', 'nous_decision:ccdde4bcf8f043839135ac3e', 'nous_decision:0d1e733bf3b449f29db036c7', 'nous_decision:c02f3a31496e49b59bfd59fb', 'nous_decision:6451adae0a9b49ef8a2fd808',
    'nous_decision:3d32de106b2f4de287b44b85', 'nous_decision:d6bfd30512834d43a6dd35d6', 'nous_decision:28901926c3ae4c05871937b4', 'nous_decision:0a5e31fd5ea246db9b6a59e3', 'nous_decision:da60804665674cf8add3d07f',
    'nous_decision:acdcd9a25baa4cde84462dc8', 'nous_decision:32676a22faf144978a293272', 'nous_decision:54123cdb7d404b3fa3ab1a2c', 'nous_decision:7b01bca48fed41be97068f9f', 'nous_decision:3d920daf07a54dc9a475d833',
    'nous_decision:0cf7729454734c1f895742d6', 'nous_decision:11134d958f774eb3916240c2', 'nous_decision:4d393715aadc4763b0e2e739', 'nous_decision:985ede2640fe498c841e998f', 'nous_decision:64b949d6bebc4930ae627c89',
    'nous_decision:8a419f7adee84370b70440eb', 'nous_decision:2facd9a7f19b42279f965237', 'nous_decision:56ab40d87d7842be9fb6cb33', 'nous_decision:81d1a2274a304b6ea9bc555c', 'nous_decision:f80bcb73b7b84d0d8afcffd1',
    'nous_decision:b7a59b1fedd24ddd903a1049', 'nous_decision:c5742fa0ddaf447db6cf3fa7', 'nous_decision:b2cba579c6fe4106b68764b3', 'nous_decision:8479881deca44e6e807eddb3', 'nous_decision:67afe4d4403c47cfa8e03d36',
    'nous_decision:a23546b057d44d4cb8c0b5c4', 'nous_decision:b9ed0bbb1dda40ccaec4a1a8', 'nous_decision:f0edbe8e9a40473880d4ad8f', 'nous_decision:626685eac25c4068a5c04a67', 'nous_decision:447df594f62d4c67a4a9a70a',
    'nous_decision:f243910d766145469d73d6b7', 'nous_decision:aa8d6dc0ef45449981b62674', 'nous_decision:5c0d70facf8d4828a56b14a2', 'nous_decision:52fb184b6a6540b4816c0d3b', 'nous_decision:efb1f40ba2314c24807931a8',
    'nous_decision:bf1fc96fa5f240958a423a6a', 'nous_decision:0b313503b5ad449aaf5d43b8', 'nous_decision:8fb8834c2ee741ee892b725e', 'nous_decision:53f2bc3c5b7444d69e343324', 'nous_decision:be0032f73c5b41dbaa3fbee8',
    'nous_decision:3cc0853506474ccbb6eb52ef', 'nous_decision:00c60cf5c0c04df99427a369', 'nous_decision:75547df1b6df49d5ae40ea6d', 'nous_decision:d37d8cf6e5f34ddcb238f1f1', 'nous_decision:759dc0c94446469da20e1cc8',
    'nous_decision:e0b7104c27344e3698c21bca', 'nous_decision:694e8c803fa240c5bce2ff7d', 'nous_decision:ded083898651461bbb3cfd9d', 'nous_decision:ddee5c0edb4c48e8b1c62e17', 'nous_decision:98a2aa4214e44803ab5a8dfd',
    'nous_decision:b6ec68604b5f49ab91717e2f', 'nous_decision:d90c0bcaddb74fea982e43b7', 'nous_decision:24e0aee821b5422e8ff21673', 'nous_decision:47416726fbb24f58a6a6311c', 'nous_decision:2d224052407f4a9c9c6332bd',
    'nous_decision:4fbffb04cd16499fa6dbc57e', 'nous_decision:acea6180ef6e4bdda1a53efb', 'nous_decision:d3b587ddab2b4fff82041191', 'nous_decision:ceea81fa6d344ddeb77b7b40', 'nous_decision:d080e3598bd84bedbb36e15b',
    'nous_decision:5785992819a3488aa2cd77d0', 'nous_decision:2dd412f21a78419fb4d52738', 'nous_decision:fb63c3fb8a564855a026369d', 'nous_decision:68435297243a434082d5869c', 'nous_decision:cf6a2dfe8f774a19af3eadf4',
    'nous_decision:4a68c68ebca04a8fb666e5de');
